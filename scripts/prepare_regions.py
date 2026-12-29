"""Download regional statistics from Eurostat: data/regions.json and a file per indicator in data/regions/.

Usage: python scripts/prepare_regions.py [indicator ...]     (all of data/eurostat_indicators.json without any)

Covers the NUTS 2 regions in data/region_map.json, plus the national totals and the EU average from the
same tables, so a region can be compared with its country. Empty cells stay missing; forecasts, values
outside an indicator's limits and known errors are left out.
"""
import json
import sys
from collections import Counter, defaultdict
from datetime import date

from common import DATA, YEAR_MAX, fetch
from region_data import (ENDS_EARLY, EUROSTAT, FEW_REGIONS, FORECAST, LATEST_FROM, Attempts, flag_list, from_first_good_year,
                         load_list, pack, remove_unlisted, removed_list, rounded_to, with_corrections, without_errors, write_indicator,
                         years_text)

API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
EU = "EU27"
COUNTRY_FIX = {"XK": "XKX"}
MIN_REGIONS = 200


def read_table(table: dict) -> tuple[dict, dict]:
    """({geo: {year: value}}, {geo: {year: flags}}) from a JSON-stat table with one value per place and year."""
    extra = {d: n for d, n in zip(table["id"], table["size"]) if n > 1 and d not in ("geo", "time")}
    if extra or table["id"].index("geo") > table["id"].index("time"):
        raise ValueError(f"unexpected dimensions {extra or table['id']}")
    places, years = ({position: code for code, position in table["dimension"][d]["category"]["index"].items()}
                     for d in ("geo", "time"))
    series, flags = defaultdict(dict), defaultdict(dict)
    marks = table.get("status", {})
    for cell, value in table["value"].items():
        place, year = divmod(int(cell), len(years))
        place, year, mark = places[place], int(years[year]), marks.get(cell, "")
        if isinstance(value, (int, float)) and year <= YEAR_MAX and FORECAST not in mark:
            series[place][year] = value
            if mark:
                flags[place][year] = mark
    return series, flags


def download(table: str, selections) -> tuple[dict, dict, str]:
    """The sum of the selections, for places and years with all of them; flags; date of the last update."""
    parts = []
    for selection in [selections] if isinstance(selections, str) else selections:
        query = "&".join(filter(None, [selection, "format=JSON", "lang=en"]))
        content = json.loads(fetch(f"{API}/{table}?{query}", lambda body: b'"value"' in body))
        parts.append((*read_table(content), content["updated"][:10]))
    return combine(parts, sum), join_flags(parts), parts[0][2]


def combine(parts: list, formula) -> dict:
    """formula([values]) for every place and year that all parts have."""
    series = [part[0] for part in parts]
    return {place: {year: formula([s[place][year] for s in series]) for year in values if all(year in s.get(place, {}) for s in series)}
            for place, values in series[0].items()}


def join_flags(parts: list) -> dict:
    joined = defaultdict(lambda: defaultdict(str))
    for _, flags, *_ in parts:
        for place, years in flags.items():
            for year, mark in years.items():
                joined[place][year] += mark
    return joined


def read_indicator(entry: dict) -> tuple[dict, dict, str]:
    values, flags, updated = download(entry["table"], entry.get("select", ""))
    if "minus" in entry:
        parts = [(values, flags), download(entry["table"], entry["minus"])]
        values, flags = combine(parts, lambda pair: pair[0] - pair[1]), join_flags(parts)
    if "per" in entry:
        other = entry["per"]
        parts = [(values, flags), download(other.get("table", entry["table"]), other.get("select", ""))]
        values = combine(parts, lambda pair: pair[0] / pair[1] * entry.get("times", 1) if pair[1] else None)
        values = {place: {y: v for y, v in series.items() if v is not None} for place, series in values.items()}
        flags = join_flags(parts)
    elif "times" in entry:
        values = {place: {year: value * entry["times"] for year, value in series.items()} for place, series in values.items()}
    return values, flags, updated


def prepare(entry: dict, values: dict, flags: dict, ids: dict, country_of: dict) -> dict:
    """The content of the indicator's file: known places, plausible values, from the first year with enough regions."""
    values = {ids[geo]: series for geo, series in values.items() if geo in ids and series}
    outdated = {place: years_text(values.pop(place)) for place in list(values) if max(values[place]) < LATEST_FROM}
    flags = {ids[geo]: years for geo, years in flags.items() if geo in ids}
    values, corrected = with_corrections(entry.get("correct", []), values, country_of)
    values, removed = without_errors(entry, values, country_of)
    is_region = lambda place: place in country_of
    if sum(map(is_region, values)) < MIN_REGIONS:
        raise ValueError(f"{entry['key']}: only {sum(map(is_region, values))} regions have data")
    values, early = from_first_good_year(values, is_region)
    return {
        "series": {place: pack({year: rounded_to(value, entry.get("digits"), entry.get("decimals")) for year, value in series.items()}) for place, series in sorted(values.items())},
        "flags": flag_list(flags, values, country_of),
        "removed": removed_list(removed, values, country_of),
        "not_shown": removed_list({FEW_REGIONS: early, ENDS_EARLY: outdated}, values, country_of),
        **({"corrected": corrected} if corrected else {})
    }


def read_places() -> tuple[dict, dict]:
    """({region: {"name", "country", "alias"}}, {Eurostat's code: the app's})"""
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
    return regions, ids


def main() -> None:
    wanted = set(sys.argv[1:])
    regions, ids = read_places()
    country_of = {code: region["country"] for code, region in regions.items()}
    attempts = Attempts()

    def refresh(entry: dict) -> None:
        values, flags, updated = read_indicator(entry)
        content = {"updated": updated, **prepare(entry, values, flags, ids, country_of)}
        write_indicator(EUROSTAT, entry["key"], content)
        covered = [s for place, s in content["series"].items() if place in regions]
        print(f"{entry['key']}: {len(covered)} regions, {min(s[0] for s in covered)}–{max(s[0] + len(s) - 2 for s in covered)}")
        for years, why, places in content["removed"]:
            print(f"    left out: {places} {years}: {why}")

    for entry in load_list(EUROSTAT):
        if not wanted or entry["key"] in wanted:
            attempts.run(entry["key"], lambda: refresh(entry))
    attempts.finish()
    remove_unlisted(EUROSTAT)
    path = DATA / "regions.json"
    path.write_text(json.dumps({"built": date.today().isoformat(), "regions": regions}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()
