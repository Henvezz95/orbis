"""Build data/world_region_map.json: the shapes of the OECD large regions, and all other countries.

Run by hand when the OECD changes its territorial grid. Needs "pip install shapely" and Node.js
(mapshaper runs through npx). Sources:
  European countries   Eurostat GISCO, (c) EuroGeographics for the administrative boundaries
  Costa Rica           geoBoundaries cantons (public domain)
  North Kalimantan     geoBoundaries districts, from BPS, WFP and OCHA (CC BY 3.0 IGO)
  disputed areas and Palestine: World Bank Official Boundaries (CC BY 4.0), see borders.py
  everything else      Natural Earth 1:10m states and provinces, without lakes (public domain)
data/world_region_shapes.json says which Natural Earth shapes or cantons make up each region.
"""
import json
from collections import defaultdict

from shapely import make_valid
from shapely.geometry import box, shape
from shapely.ops import unary_union

from borders import area, feature, load, main_parts, polygons, read_topology, to_topology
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
COUNTRY_FIX = {"KOS": "XKX", "SDS": "SSD", "SOL": "SOM", "KAB": "KAZ"}
NAMES = {"ATF": "French Southern Lands"}
NORTH_OF_WESTERN_SAHARA = box(-20, 27.6667, 0, 40)
# Shapes from other sources, Antarctica, and what Natural Earth has for some disputed areas
SKIPPED = {"CRI", "CYN", "ATA", "KAS", "SAH", "PSX", "FLK", "SGS"}
ENTIRELY_DISPUTED = "IN01"  # Jammu and Kashmir: its shape is that of the disputed area
SMALLEST_PART = 400  # km2; smaller islands are left out unless they matter for their region
SMALLEST_COUNTRY = 2000
SMALL_REGION = 6000
DETAIL = {"small region": 2500, "region": 7000, "country": 20000}  # metres


def geoboundaries(country: str) -> dict:
    link = json.loads(fetch(GEOBOUNDARIES.format(country)))["simplifiedGeometryGeoJSON"]
    return {f["properties"]["shapeName"]: make_valid(shape(f["geometry"])) for f in json.loads(fetch(link))["features"]}


def collect() -> tuple[dict, dict, dict]:
    """{region: geometry}, {country: geometry} for the countries without regional data, {disputed area: geometry}."""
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
    countries, disputed = load()
    others["PSE"] = [countries["PSE"]]
    others["MAR"] = [unary_union(others["MAR"]).intersection(NORTH_OF_WESTERN_SAHARA)]
    apart = unary_union([*disputed.values(), countries["PSE"]])
    regions = {code: unary_union(parts[code]).difference(apart) for code in regions}
    others = {code: unary_union(g) if code == "PSE" else unary_union(g).difference(apart) for code, g in others.items()}
    return regions, {code: g for code, g in others.items() if sum(map(area, polygons(g))) >= SMALLEST_COUNTRY}, disputed


def main() -> None:
    regions, others, disputed = collect()
    info = json.loads((DATA / "world_regions.json").read_text(encoding="utf-8"))["regions"]
    # Two regions of India lie in disputed areas, one of them entirely
    covered = {details["region"]: key for key, details in
               json.loads((DATA / "disputed_areas.json").read_text(encoding="utf-8")).items() if "region" in details}
    features = []
    for kind, shapes, smallest in (("region", regions, SMALLEST_PART), ("country", others, SMALLEST_COUNTRY),
                                   ("disputed", disputed, 0)):
        for code, geometry in shapes.items():
            if code == ENTIRELY_DISPUTED:
                continue
            small = kind != "country" and sum(map(area, polygons(geometry))) < SMALL_REGION or code == "PSE"
            detail = DETAIL["small region" if small else "region" if kind == "disputed" else kind]
            features.append(feature(code, kind, detail, geometry if code == "PSE" else main_parts(geometry, smallest)))
    topology = to_topology(features, 20000)
    objects = topology["objects"]
    objects["regions"], objects["neighbours"] = objects.pop("region"), objects.pop("country")
    arcs_of = {item["id"]: item["arcs"] if item["type"] == "MultiPolygon" else [item["arcs"]]
               for kind in ("regions", "disputed") for item in objects[kind]["geometries"]}
    objects["regions"]["geometries"] = [
        {"type": "MultiPolygon", "arcs": arcs_of.get(code, []) + arcs_of.get(covered.get(code), []), "id": code,
         "properties": {"country": info[code]["country"]}} for code in info]
    for item in objects["neighbours"]["geometries"]:
        item["properties"] = {"name": NAMES[item["id"]]} if item["id"] in NAMES else {}
    path = DATA / "world_region_map.json"
    path.write_text(json.dumps(topology, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e6:.2f} MB): {len(regions)} regions, {len(others)} other countries")


if __name__ == "__main__":
    main()
