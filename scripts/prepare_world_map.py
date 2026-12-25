"""Build data/world_map.json: the countries of the world and the disputed areas between them.

Run by hand when the World Bank updates its boundaries. Needs "pip install shapely" and Node.js
(mapshaper runs through npx). The rules are in borders.py. Places too small for a shape are dots
(data/small_places.json).
"""
import json

from shapely.ops import unary_union

from borders import add_shape, area, feature, load, main_parts, natural_earth, polygons, to_topology
from common import DATA

SMALLEST_PART = 2500  # km2; smaller islands are left out unless they matter for their country
WITHOUT_DATA = {"ATF"}  # the French Southern Lands; Antarctica is added below
ALL_PARTS = {"PSE", "golan_heights", "india_china_border", "southern_kurils"}  # small, but part of the rules: Gaza
SMALL = 15000         # km2
DETAIL = {"exact": 1200, "small": 5000, "usual": 6000}  # metres; one pixel is 2 km at the largest zoom
QUANTIZATION = 20000


def main() -> None:
    names = json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"]
    dots = json.loads((DATA / "small_places.json").read_text(encoding="utf-8"))
    countries, disputed = load()
    countries = {code: g for code, g in countries.items() if (code in names or code in WITHOUT_DATA) and code not in dots}
    missing = set(names) - set(countries) - set(dots) - {"WLD"}
    if missing:
        raise ValueError(f"neither a shape nor a dot: {sorted(missing)}")
    everything_disputed = unary_union(list(disputed.values()))
    features = []
    for kind, shapes in (("countries", countries), ("disputed", disputed)):
        for code, geometry in shapes.items():
            if kind == "countries":
                geometry = geometry.difference(everything_disputed)
            size = sum(map(area, polygons(geometry)))
            detail = DETAIL["exact" if code in ALL_PARTS else "small" if size < SMALL else "usual"]
            features.append(feature(code, kind, detail, geometry if code in ALL_PARTS else main_parts(geometry, SMALLEST_PART)))
    topology = to_topology(features, QUANTIZATION)
    # Without figures, and not on the World Bank's map
    antarctica = next(g for info, g in natural_earth("ne_110m_admin_0_countries") if info["ADM0_A3"] == "ATA")
    add_shape(topology, "countries", "ATA", main_parts(antarctica, SMALLEST_PART))
    path = DATA / "world_map.json"
    path.write_text(json.dumps(topology, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e3:.0f} kB): "
          + ", ".join(f"{len(shapes['geometries'])} {kind}" for kind, shapes in topology["objects"].items()),
          f"{sum(map(len, topology['arcs']))} points")


if __name__ == "__main__":
    main()
