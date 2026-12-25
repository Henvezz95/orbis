"""The borders that all three maps share, from the World Bank's Official Boundaries (CC BY 4.0).

The rules, also explained in the app's help:
  1. A place has a shape or a dot of its own if the sources publish figures for it. So Taiwan
     is separate, although the World Bank draws it as part of China.
  2. Borders are the World Bank's.
  3. Areas whose status the World Bank lists as "non-determined" belong to no country on the
     map: they are striped (data/disputed_areas.json). Its file has no shape at all for the
     southern Kuril Islands, so they come from Natural Earth. Left out because they would be
     too small to see: the UN buffer zone in Cyprus, no man's land near Latrun, Diego Garcia.
"""
import json
import subprocess
import tempfile
from math import radians, sin
from pathlib import Path

from shapely import make_valid
from shapely.affinity import translate
from shapely.geometry import MultiPolygon, Point, Polygon, box, mapping, shape
from shapely.ops import unary_union

from common import DATA, RAW, fetch

WORLD_BANK = ("https://datacatalogfiles.worldbank.org/ddh-published/0038272/3/DR0095369/World%20Bank%20Official%20Boundaries"
              "%20%28GeoJSON%29/World%20Bank%20Official%20Boundaries%20-%20Admin%200_all_layers.geojson")
NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{}.geojson"
CODE_FIX = {"WBG": "PSE", "ROM": "ROU", "TMP": "TLS", "DRC": "COD", "ADO": "AND", "SJM": "NOR", "ALA": "FIN"}
TAIWAN = box(119.2, 21.7, 122.2, 25.4)
UNDETERMINED = "Non-determined legal status area"


def polygons(geometry) -> list:
    if geometry.geom_type == "Polygon":
        return [geometry]
    return [p for part in getattr(geometry, "geoms", []) for p in polygons(part)]


def area(polygon) -> float:
    """Area in km2 on the sphere."""
    def ring(points):
        points = list(points.coords)
        return abs(sum(radians(x2 - x1) * (2 + sin(radians(y1)) + sin(radians(y2)))
                       for (x1, y1), (x2, y2) in zip(points, points[1:])) * 6371.0088 ** 2 / 2)
    return ring(polygon.exterior) - sum(ring(hole) for hole in polygon.interiors)


def main_parts(geometry, smallest: float):
    """Drop small islands, but keep any that is at least a fifth of the largest part."""
    parts = [(area(p), p) for p in polygons(geometry)]
    limit = min(smallest, max(size for size, _ in parts) / 5)
    return MultiPolygon([p for size, p in parts if size >= limit])


def join_at_180(geometry):
    """Files cut Russia and Fiji in two at the 180th meridian; join them, or the cut shows as a border."""
    parts = polygons(geometry)
    if not (any(p.bounds[2] > 179.99 for p in parts) and any(p.bounds[0] < -179.99 for p in parts)):
        return geometry
    moved = [translate(p, xoff=360) if p.bounds[2] < 0 and p.bounds[0] < -168 else p for p in parts]
    return unary_union([p.buffer(1e-6) for p in moved])


def natural_earth(name: str) -> list:
    path = RAW / f"{name}.geojson"
    if not path.exists():
        path.write_bytes(fetch(NATURAL_EARTH.format(name)))
    return [(f["properties"], make_valid(shape(f["geometry"]))) for f in json.loads(path.read_text(encoding="utf-8"))["features"]]


def load() -> tuple[dict, dict]:
    """{country: geometry} and {disputed area: geometry}."""
    path = RAW / "world_bank_borders.geojson"  # 158 MB
    if not path.exists():
        path.write_bytes(fetch(WORLD_BANK))
    areas = json.loads((DATA / "disputed_areas.json").read_text(encoding="utf-8"))
    countries, disputed = {}, {}
    for feature in json.loads(path.read_text(encoding="utf-8"))["features"]:
        info, geometry = feature["properties"], make_valid(shape(feature["geometry"]))
        if info["WB_STATUS"] == UNDETERMINED:
            name = info["NAM_0"].strip()
            for key, details in areas.items():
                if name in details["in_file"] and ("around" not in details or geometry.contains(Point(details["around"]))):
                    disputed.setdefault(key, []).append(geometry)
            continue
        code = CODE_FIX.get(info["WB_A3"], info["WB_A3"])
        if code == "CHN":
            parts = polygons(geometry)
            countries["TWN"] = [p for p in parts if TAIWAN.contains(p)]
            geometry = MultiPolygon([p for p in parts if not TAIWAN.contains(p)])
            assert sum(map(area, countries["TWN"])) > 35000
        countries.setdefault(code, []).append(geometry)
    disputed["southern_kurils"] = [g for info, g in natural_earth("ne_10m_admin_0_disputed_areas")
                                   if info["NOTE_BRK"] == "Admin. by Russia; Claimed by Japan"]
    assert set(disputed) == set(areas), set(areas) ^ set(disputed)
    return ({code: join_at_180(unary_union(parts)) for code, parts in countries.items()},
            {key: unary_union(parts) for key, parts in disputed.items()})


SEAM = -168.9  # degrees; between Russia and Alaska, where no country is cut in two


# "clean" closes the thin gaps between shapes of different origin, so borders are shared
SIMPLIFY = ["-clean", "gap-fill-area=3000km2", "sliver-control=1",
            "-simplify", "weighted", "keep-shapes", "variable", "interval=detail", "-clean"]


def to_topology(features: list, quantization: int, steps=SIMPLIFY) -> dict:
    """Features with "id", "kind" and "detail" (metres) -> one topology with an object per kind.

    The map is turned while mapshaper works, because it needs longitudes from -180 to 180.
    """
    turn = SEAM + 180
    turned = [{**f, "geometry": mapping(MultiPolygon([
        translate(p, xoff=(360 if p.representative_point().x < SEAM else 0) - turn) for p in polygons(f["geometry"])]))} for f in features]
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, "all.geojson"), Path(folder, "out.json")
        source.write_text(json.dumps({"type": "FeatureCollection", "features": turned}), encoding="utf-8")
        subprocess.run(["npx", "--yes", "mapshaper", str(source), *steps, "-split", "kind",
                        "-o", str(target), "format=topojson", f"quantization={quantization}"], check=True)
        topology = json.loads(target.read_text(encoding="utf-8"))
    topology["transform"]["translate"][0] += turn
    for shapes in topology["objects"].values():
        for item in shapes["geometries"]:
            item["id"] = item.pop("properties")["id"]
        lost = [item["id"] for item in shapes["geometries"] if not item.get("arcs")]
        if lost:
            raise ValueError(f"these shapes disappeared: {lost}")
    return topology


def feature(code: str, kind: str, detail: int, geometry) -> dict:
    return {"type": "Feature", "properties": {"id": code, "kind": kind, "detail": detail}, "geometry": geometry}


def read_topology(topology: dict):
    """Yield (properties, geometry) of every shape in a quantized TopoJSON file."""
    (sx, sy), (tx, ty) = topology["transform"]["scale"], topology["transform"]["translate"]
    arcs = []
    for arc in topology["arcs"]:
        x = y = 0
        points = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            points.append((x * sx + tx, y * sy + ty))
        arcs.append(points)

    def ring(indices):
        points = []
        for i in indices:
            arc = arcs[i] if i >= 0 else arcs[~i][::-1]
            points += arc[1:] if points else arc
        return points

    for item in next(iter(topology["objects"].values()))["geometries"]:
        if item.get("arcs"):
            parts = [item["arcs"]] if item["type"] == "Polygon" else item["arcs"]
            yield item["properties"], make_valid(MultiPolygon([Polygon(ring(p[0]), [ring(h) for h in p[1:]]) for p in parts]))


def add_shape(topology: dict, kind: str, code: str, geometry) -> None:
    """Add a shape without neighbours as it is."""
    (sx, sy), (tx, ty) = topology["transform"]["scale"], topology["transform"]["translate"]
    parts = []
    for polygon in polygons(geometry):
        points = [(round((x - tx) / sx), round((y - ty) / sy)) for x, y in polygon.exterior.coords]
        steps = [points[0]] + [(x2 - x1, y2 - y1) for (x1, y1), (x2, y2) in zip(points, points[1:]) if (x1, y1) != (x2, y2)]
        parts.append([[len(topology["arcs"])]])
        topology["arcs"].append([list(step) for step in steps])
    topology["objects"][kind]["geometries"].append({"type": "MultiPolygon", "arcs": parts, "id": code})
