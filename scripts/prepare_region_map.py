"""Download the NUTS 2 region boundaries and write data/region_map.json.

Run by hand when Eurostat publishes a new NUTS version (about every three years).
Neighbouring countries without regional data come from the same source, so that their
borders and coasts match the regions. Disputed areas follow borders.py: Western Sahara is one in
this source too, and the Golan Heights are cut out of Syria. Needs what prepare_world_map.py needs.
"""
import json

from shapely.ops import unary_union

from borders import area, feature, load, polygons, read_topology, to_topology
from common import DATA, fetch

GISCO = "https://gisco-services.ec.europa.eu/distribution/v2"
VERSION, SCALE = 2024, "20M"
NEIGHBOURS = set("GBR IMN JEY GGY FRO AND MCO SMR VAT GIB UKR BLR MDA RUS GEO ARM AZE SYR IRQ IRN LBN ISR PSE JOR "
                 "EGY LBY TUN DZA MAR ESH SAU KAZ GRL".split())
SINGLE_REGION = {"CY": "Cyprus", "EE": "Estonia", "IS": "Iceland", "LI": "Liechtenstein", "LU": "Luxembourg",
                 "LV": "Latvia", "ME": "Montenegro", "MK": "North Macedonia", "MT": "Malta", "XK": "Kosovo"}


def used_arcs(arcs, found: set) -> set:
    for item in arcs:
        if isinstance(item, list):
            used_arcs(item, found)
        else:
            found.add(item if item >= 0 else ~item)
    return found


def renumber(arcs, position: dict):
    return [renumber(a, position) if isinstance(a, list) else position[a] if a >= 0 else ~position[~a] for a in arcs]


def subset(topology: dict, name: str, describe) -> dict:
    """Keep the shapes for which describe(properties) returns (id, properties), and only their arcs."""
    kept, arcs = [], set()
    for shape in next(iter(topology["objects"].values()))["geometries"]:
        description = describe(shape.get("properties") or {})
        if description and shape.get("arcs"):
            kept.append({"type": shape["type"], "id": description[0], "properties": description[1], "arcs": shape["arcs"]})
            used_arcs(shape["arcs"], arcs)
    order = sorted(arcs)
    position = {old: new for new, old in enumerate(order)}
    for shape in kept:
        shape["arcs"] = renumber(shape["arcs"], position)
    out = {"type": "Topology", "objects": {name: {"type": "GeometryCollection", "geometries": sorted(kept, key=lambda s: s["id"])}},
           "arcs": [topology["arcs"][i] for i in order]}
    return {**out, "transform": topology["transform"]} if "transform" in topology else out


def describe_region(p: dict):
    country = p["CNTR_CODE"]
    return p["NUTS_ID"], {"name": SINGLE_REGION.get(country, p["NAME_LATN"].strip()), "country": p["ISO3_CODE"]}


def prepare_neighbours(countries: dict) -> dict:
    shapes = {info["ISO3_CODE"]: (info["NAME_ENGL"], geometry) for info, geometry in read_topology(countries)
              if info.get("ISO3_CODE") in NEIGHBOURS}
    geometry = {code: g for code, (_, g) in shapes.items()}
    golan = load()[1]["golan_heights"].difference(geometry["ISR"])
    # What is left of Syria on the far side of the Golan Heights is only a difference between the two sources
    syria = polygons(geometry["SYR"].difference(golan))
    largest = max(syria, key=area)
    disputed = {"golan_heights": unary_union([golan, *(p for p in syria if p is not largest)]), "western_sahara": geometry.pop("ESH")}
    geometry["SYR"] = largest
    topology = to_topology([*(feature(code, "neighbours", 0, g) for code, g in geometry.items()),
                            *(feature(code, "disputed", 0, g) for code, g in disputed.items())], 100000, steps=[])
    for item in topology["objects"]["neighbours"]["geometries"]:
        item["properties"] = {"name": shapes[item["id"]][0]}
    return topology


def main() -> None:
    regions = json.loads(fetch(f"{GISCO}/nuts/topojson/NUTS_RG_{SCALE}_{VERSION}_4326_LEVL_2.json"))
    countries = json.loads(fetch(f"{GISCO}/countries/topojson/CNTR_RG_{SCALE}_2024_4326.json"))
    out = {"regions": subset(regions, "regions", describe_region),
           "neighbours": prepare_neighbours(countries)}
    path = DATA / "region_map.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
