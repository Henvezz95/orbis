"""Build data/world_region_map.json: the shapes of the OECD large regions, and all other countries.

Run by hand when the OECD changes its territorial grid. Needs "pip install shapely" and Node.js
(mapshaper runs through npx). Sources:
  European countries   Eurostat GISCO, (c) EuroGeographics for the administrative boundaries
  Costa Rica           geoBoundaries cantons (public domain)
  North Kalimantan     geoBoundaries districts, from BPS, WFP and OCHA (CC BY 3.0 IGO)
  everything else      Natural Earth 1:10m states and provinces, without lakes (public domain)
data/world_region_shapes.json says which Natural Earth shapes or cantons make up each region.
"""
import json
import subprocess
import tempfile
from collections import defaultdict
from math import radians, sin
from pathlib import Path

from shapely import make_valid
from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.ops import unary_union

from common import DATA, fetch

NATURAL_EARTH = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
                 "ne_10m_admin_1_states_provinces_lakes.geojson")
GISCO = "https://gisco-services.ec.europa.eu/distribution/v2/nuts/topojson/NUTS_RG_20M_{}_4326_LEVL_{}.json"
GEOBOUNDARIES = "https://www.geoboundaries.org/api/current/gbOpen/{}/ADM2/"
# (version, level) in order of preference; the United Kingdom left NUTS after 2021
NUTS_LAYERS = [(2024, 2), (2024, 1), (2021, 1), (2024, 3)]
NUTS_FIX = {"IS001": "IS01", "IS002": "IS02"}  # Iceland's two OECD regions are NUTS 3 regions
NORTH_KALIMANTAN = {"Bulungan", "Kota Tarakan", "Malinau", "Nunukan", "Tana Tidung"}
CRIMEA = {"UA-43", "UA-40"}  # drawn with Ukraine, as in the Eurostat map
# Natural Earth's own codes -> the codes used in the app
COUNTRY_FIX = {"KOS": "XKX", "PSX": "PSE", "SAH": "ESH", "SDS": "SSD", "SOL": "SOM", "KAB": "KAZ"}
NAMES = {"ESH": "Western Sahara", "ATF": "French Southern Lands", "SGS": "South Georgia", "FLK": "Falkland Islands"}
SKIPPED = {"CRI", "CYN", "ATA", "KAS"}  # shapes from other sources, Antarctica and a disputed glacier
SMALLEST_PART = 400  # km2; smaller islands are left out unless they matter for their region
SMALLEST_COUNTRY = 2000
SMALL_REGION = 6000
DETAIL = {"small region": 2500, "region": 7000, "country": 20000}  # metres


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


def geoboundaries(country: str) -> dict:
    link = json.loads(fetch(GEOBOUNDARIES.format(country)))["simplifiedGeometryGeoJSON"]
    return {f["properties"]["shapeName"]: make_valid(shape(f["geometry"])) for f in json.loads(fetch(link))["features"]}


def main_parts(geometry, smallest: float):
    """Drop small islands, but keep any that is at least a fifth of the largest part."""
    parts = [(area(p), p) for p in polygons(geometry)]
    limit = min(smallest, max(size for size, _ in parts) / 5)
    return MultiPolygon([p for size, p in parts if size >= limit])


def collect() -> tuple[dict, dict]:
    """{region: geometry} and {country: geometry} for the countries without regional data."""
    regions = json.loads((DATA / "world_regions.json").read_text(encoding="utf-8"))["regions"]
    assigned = json.loads((DATA / "world_region_shapes.json").read_text(encoding="utf-8"))
    parts, others = defaultdict(list), defaultdict(list)

    for version, nuts_level in NUTS_LAYERS:
        for info, geometry in read_topology(json.loads(fetch(GISCO.format(version, nuts_level)))):
            code = NUTS_FIX.get(info["NUTS_ID"], info["NUTS_ID"])
            wanted = regions.get(code, {}).get("country") not in (None, "MEX")  # Mexico's codes look like Montenegro's
            if wanted and code not in parts and (version == 2024 or code.startswith("UK")):
                parts[code].append(geometry)
    from_gisco = {regions[code]["country"] for code in parts}

    for canton, geometry in geoboundaries("CRI").items():
        parts[assigned["CRI"].get(canton, "CR01")].append(geometry)
    districts = geoboundaries("IDN")
    north_kalimantan = unary_union([districts[name] for name in NORTH_KALIMANTAN])

    for feature in json.loads(fetch(NATURAL_EARTH))["features"]:
        info, geometry = feature["properties"], make_valid(shape(feature["geometry"]))
        code, country = info["iso_3166_2"], info["adm0_a3"]
        region = assigned.get(country, {}).get(code)
        if code == "ID-KI":  # drawn before North Kalimantan became a province
            parts["ID24"].append(geometry.difference(north_kalimantan))
            parts["ID2A"].append(geometry.intersection(north_kalimantan))
        elif code == "IN-DH":  # one shape for two territories
            for p in polygons(geometry):
                parts["IN13" if p.centroid.x > 72.95 else "IN15"].append(p)
        elif code == "CO-CUN" and info["name"] == "Bogota":
            parts["CO11"].append(geometry)
        elif region:
            parts[region].append(geometry)
        elif country not in from_gisco | SKIPPED:
            others["UKR" if code in CRIMEA else COUNTRY_FIX.get(country, country)].append(geometry)

    missing = set(regions) - set(parts)
    if missing:
        raise ValueError(f"no shape for {sorted(missing)}")
    others = {code: unary_union(g) for code, g in others.items()}
    others = {code: g for code, g in others.items() if sum(map(area, polygons(g))) >= SMALLEST_COUNTRY}
    return {code: unary_union(parts[code]) for code in regions}, others


def main() -> None:
    regions, others = collect()
    info = json.loads((DATA / "world_regions.json").read_text(encoding="utf-8"))["regions"]
    features = []
    for kind, shapes, smallest in (("region", regions, SMALLEST_PART), ("country", others, SMALLEST_COUNTRY)):
        for code, geometry in shapes.items():
            size = "small region" if kind == "region" and sum(map(area, polygons(geometry))) < SMALL_REGION else kind
            features.append({"type": "Feature", "properties": {"id": code, "kind": kind, "detail": DETAIL[size]},
                             "geometry": mapping(main_parts(geometry, smallest))})
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, "all.geojson"), Path(folder, "out.json")
        source.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")
        # "clean" closes the thin gaps between shapes of different origin, so borders are shared
        subprocess.run(["npx", "--yes", "mapshaper", str(source), "-clean", "gap-fill-area=3000km2", "sliver-control=1",
                        "-simplify", "weighted", "keep-shapes", "variable", "interval=detail",
                        "-clean", "-split", "kind", "-o", str(target), "format=topojson", "quantization=12000",
                        "id-field=id"], check=True)
        topology = json.loads(target.read_text(encoding="utf-8"))
    objects = topology["objects"]
    objects["regions"], objects["neighbours"] = objects.pop("region"), objects.pop("country")
    for shape_ in objects["regions"]["geometries"]:
        shape_["properties"] = {"country": info[shape_["id"]]["country"]}
    for shape_ in objects["neighbours"]["geometries"]:
        code = shape_["id"]
        shape_["properties"] = {"name": NAMES[code]} if code in NAMES else {}
    path = DATA / "world_region_map.json"
    path.write_text(json.dumps(topology, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e6:.2f} MB): {len(regions)} regions, {len(others)} other countries")


if __name__ == "__main__":
    main()
