"""Download regional statistics from Eurostat and write data/regions.json.

Covers the NUTS 2 regions in data/region_map.json, plus the national totals and the
EU average from the same tables, so a region can be compared with its country.
Empty cells stay missing; values outside an indicator's plausible range are dropped.
"""
import json
from collections import Counter
from datetime import date

from common import DATA, YEAR_MAX, fetch

API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
EU = "EU27"
COUNTRY_FIX = {"XK": "XKX"}

# key: (Eurostat table, selection of every other dimension, plausible range)
INDICATORS = {
    "eu_gdp": ("nama_10r_2gdp", "unit=EUR_HAB", (100, 500_000)),
    "eu_gdp_pps": ("nama_10r_2gdp", "unit=PPS_EU27_2020_HAB", (100, 500_000)),
    "eu_income": ("nama_10r_2hhinc", "direct=BAL&na_item=B6N&unit=PPS_EU27_2020_HAB", (100, 200_000)),
    "eu_unemployment": ("lfst_r_lfu3rt", "sex=T&age=Y15-74&isced11=TOTAL", (0, 60)),
    "eu_poverty": ("ilc_peps11n", "", (0, 100)),
    "eu_degree": ("edat_lfse_04", "sex=T&age=Y25-64&isced11=ED5-8", (0, 100)),
    "eu_rd": ("rd_e_gerdreg", "sectperf=TOTAL&unit=PC_GDP", (0, 25)),
    "eu_fertility": ("demo_r_find2", "indic_de=TOTFERRT&unit=NR", (0.3, 10)),
    "eu_life": ("demo_r_mlifexp", "sex=T&age=Y_LT1", (40, 95)),
    "eu_age": ("demo_r_pjanind2", "indic_de=MEDAGEPOP&unit=YR", (10, 70)),
    "eu_density": ("demo_r_d3dens", "", (0.1, 50_000)),
    "eu_tourism": ("tour_occ_nin2", "c_resid=TOTAL&unit=P_THAB&nace_r2=I551-I553", (0, 1_000_000)),
    "eu_population": ("demo_r_d2jan", "sex=T&age=TOTAL", (1, 1e9)),
}
MIN_REGIONS = 200
MIN_FIRST_YEAR_COVERAGE = 0.4  # start a series once this share of its regions reports
MAX_IMPLAUSIBLE = 0.01


def read_table(table: dict) -> dict:
    """{geo: {year: value}} from a JSON-stat table with one value per place and year."""
    extra = {d: n for d, n in zip(table["id"], table["size"]) if n > 1 and d not in ("geo", "time")}
    if extra or table["id"][-2:] != ["geo", "time"]:
        raise ValueError(f"unexpected dimensions {extra or table['id']}")
    places, years = ({position: code for code, position in table["dimension"][d]["category"]["index"].items()}
                     for d in ("geo", "time"))
    series = {}
    for cell, value in table["value"].items():
        place, year = divmod(int(cell), len(years))
        if isinstance(value, (int, float)) and int(years[year]) <= YEAR_MAX:
            series.setdefault(places[place], {})[int(years[year])] = value
    return series


def pack(values: dict) -> list:
    first, last = min(values), max(values)
    return [first] + [values.get(year) for year in range(first, last + 1)]


def prepare(key: str, series: dict, limits: tuple, ids: dict) -> dict:
    """Keep known places and plausible values, from the first year with enough regions."""
    kept, dropped, total = {}, [], 0
    for geo, values in series.items():
        if geo not in ids:
            continue
        total += len(values)
        dropped += [(geo, y, v) for y, v in values.items() if not limits[0] <= v <= limits[1]]
        kept[ids[geo]] = {y: v for y, v in values.items() if limits[0] <= v <= limits[1]}
    if dropped:
        print(f"  {key}: dropped {len(dropped)} implausible values, e.g. {dropped[:3]}")
    if len(dropped) > MAX_IMPLAUSIBLE * total:
        raise ValueError(f"{key}: too many implausible values ({len(dropped)} of {total})")

    regions = [values for place, values in kept.items() if len(place) == 4 and place != EU and values]
    if len(regions) < MIN_REGIONS:
        raise ValueError(f"{key}: only {len(regions)} regions have data")
    coverage = Counter(year for values in regions for year in values)
    start = min(y for y, n in coverage.items() if n >= MIN_FIRST_YEAR_COVERAGE * len(regions))
    kept = {place: {y: v for y, v in values.items() if y >= start} for place, values in kept.items()}
    return {place: pack(values) for place, values in sorted(kept.items()) if values}


def main() -> None:
    topology = json.loads((DATA / "region_map.json").read_text(encoding="utf-8"))["regions"]
    names = json.loads((DATA / "region_names.json").read_text(encoding="utf-8"))
    regions, ids = {}, {"EU27_2020": EU}
    for geometry in topology["objects"]["regions"]["geometries"]:
        code, info = geometry["id"], geometry["properties"]
        custom = names.get(code, {})
        country = COUNTRY_FIX.get(info["country"], info["country"])
        regions[code] = {"name": custom.get("name", info["name"]), "country": country}
        if "alias" in custom:
            regions[code]["alias"] = custom["alias"]
        ids[code] = code
    per_country = Counter(region["country"] for region in regions.values())
    # A country that is a single region needs no separate national total
    ids.update({code[:2]: r["country"] for code, r in regions.items() if per_country[r["country"]] > 1})
    unknown = set(names) - set(regions)
    if unknown:
        raise ValueError(f"region_names.json has unknown codes: {sorted(unknown)}")

    metrics, sources = {}, {}
    for key, (dataset, selection, limits) in INDICATORS.items():
        query = "&".join(filter(None, [selection, "format=JSON", "lang=en"]))
        table = json.loads(fetch(f"{API}/{dataset}?{query}", lambda body: b'"value"' in body))
        metrics[key] = prepare(key, read_table(table), limits, ids)
        sources[key] = f"Eurostat, table {dataset} (updated {table['updated'][:10]})"
        covered = [s for place, s in metrics[key].items() if place in regions]
        print(f"{key}: {len(covered)} regions, {min(s[0] for s in covered)}–{max(s[0] + len(s) - 2 for s in covered)}")

    out = {"meta": {"built": date.today().isoformat(), "sources": sources}, "regions": regions, "metrics": metrics}
    path = DATA / "regions.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
