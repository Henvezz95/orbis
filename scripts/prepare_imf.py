"""Download the IMF's public finance figures and write data/imf.json.

Usage: python scripts/prepare_imf.py      # after a new World Economic Outlook, in April and October

Two datasets are combined, both in % of GDP:
- World Economic Outlook (WEO): almost every country since about 1980. It also holds estimates
  and forecasts; the IMF names the last recorded year of every series, and later ones are dropped.
- Public Finances in Modern History (FPP): 151 countries, with longer series and no forecasts.
A country's line follows FPP until the two agree, and the newer WEO from there on.

For some countries FPP starts with the central government alone and later includes the regions and
the municipalities (France in 1978: from 21 to 45%). Only the years after that change are used.
FPP's own markers say when it happens; Our World in Data publishes them as separate series.

Inflation in the app comes from the World Bank. Here is only what it lacks, taken from the WEO.

This script is not part of the monthly refresh: the WEO appears twice a year, and the IMF
wants to be asked before regular automatic downloads (https://www.imf.org/en/about/copyright-and-terms).
"""
import json
import re
import statistics
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date

from common import DATA, OWID_CODE_FIX, YEAR_MAX, YEAR_MIN, fetch

WEO_API = "https://api.imf.org/external/sdmx/2.1/data/IMF.RES,WEO/.{}.A"
FPP_API = "https://www.imf.org/external/datamapper/api/v1/{}"
FPP_COVERAGE_API = "https://api.ourworldindata.org/v1/indicators/{}.{}.json"
FPP_COVERAGE = {"budget": 1270198, "debt": 1270199}  # 1 = whole government, 0 = central government
INFLATION_API = ("https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG"
                 f"?format=json&per_page=20000&date={YEAR_MIN}:{YEAR_MAX}")
CODE_FIX = {"KOS": "XKX", "WBG": "PSE", "G119": "G7", "G163": "EMU", "G998": "EUU"}
GROUPS = ("G7", "EMU", "EUU")  # the IMF's groups with the same members as in data/groups.json

WEO_SERIES = {"debt": "GGXWDG_NGDP", "balance": "GGXCNL_NGDP", "spending": "GGX_NGDP",
              "revenue": "GGR_NGDP", "inflation": "PCPIPCH"}
FPP_SERIES = {"debt": "d", "spending": "exp", "revenue": "rev", "interest": "ie"}

WEO_CREDIT = "International Monetary Fund, World Economic Outlook ({}), recorded years only"
FPP_CREDIT = "International Monetary Fund, Public Finances in Modern History"

# Errors in the source: (indicator, country) -> the years before this one are left out
IMPLAUSIBLE = {
    ("spending", "GNQ"): 1996, ("balance", "GNQ"): 1996,  # spending up to 595% of GDP, revenue 20 to 50%
    ("revenue", "COL"): 1982,  # 0.04% of GDP, then 11%
}

ENOUGH_YEARS = 15  # of WEO figures, to do without FPP


# ---- Reading ----
def last_recorded_year(text) -> int:
    """"2025" -> 2025; the fiscal year "FY2024/25" -> 2024, so that no estimate slips in; 0 if there is none."""
    found = re.search(r"\d{4}", text or "")
    return int(found.group()) if found else 0


def read_weo(xml: bytes, places: set, groups: dict | None = None) -> tuple:
    """({indicator: {iso3: {year: value}}} without estimates, {(indicator, iso3): last recorded year}, release)"""
    root = ET.fromstring(xml)
    tag = lambda element: element.tag.rpartition("}")[2]
    iso3 = lambda element: CODE_FIX.get(element.get("COUNTRY"), element.get("COUNTRY"))
    last = {(e.get("INDICATOR"), iso3(e)): last_recorded_year(e.get("LATEST_ACTUAL_ANNUAL_DATA"))
            for e in root.iter() if tag(e) == "Group"}
    # Most groups have no last recorded year of their own: it is that of the last member
    for group, members in (groups or {}).items():
        for indicator in WEO_SERIES.values():
            if not last.get((indicator, group)):
                last[indicator, group] = min(last.get((indicator, member), 0) for member in members)
    series = defaultdict(dict)
    for element in root.iter():
        if tag(element) != "Series" or iso3(element) not in places:
            continue
        key = element.get("INDICATOR"), iso3(element)
        values = {int(o.get("TIME_PERIOD")): float(o.get("OBS_VALUE")) for o in element
                  if o.get("OBS_VALUE") not in (None, "", "NaN")}
        values = {y: v for y, v in values.items() if YEAR_MIN <= y <= min(YEAR_MAX, last.get(key, 0))}
        if values:
            series[key[0]][key[1]] = values
    published = next(e.get("PUBLICATION_DATE") for e in root.iter() if e.get("PUBLICATION_DATE"))
    return series, last, date.fromisoformat(published[:10])


def read_fpp(body: bytes, places: set, last: dict) -> dict:
    """FPP does not mark estimates, so it stops where the same country stops in the WEO."""
    values, = json.loads(body)["values"].values()
    out = {}
    for iso3, years in values.items():
        end = min(YEAR_MAX, last.get(iso3, YEAR_MAX))
        kept = {int(y): v for y, v in years.items() if v is not None and YEAR_MIN <= int(y) <= end}
        if iso3 in places and kept:
            out[iso3] = kept
    return out


def read_coverage(data: bytes, metadata: bytes) -> dict:
    """{iso3: first year for the whole government}, for the countries that change within the series."""
    data, entities = json.loads(data), json.loads(metadata)["dimensions"]["entities"]["values"]
    codes = {e["id"]: OWID_CODE_FIX.get(e["code"], e["code"]) for e in entities}
    marks = defaultdict(dict)
    for entity, year, mark in zip(data["entities"], data["years"], data["values"]):
        marks[codes[entity]][year] = mark
    changes = {}
    for iso3, years in marks.items():
        whole = [y for y, mark in years.items() if mark]
        if whole and not all(mark for y, mark in years.items() if y >= min(whole)):
            raise ValueError(f"{iso3}: the coverage changes more than once")
        if whole:
            changes[iso3] = min(whole)
    return changes


# ---- Combining ----
def agree(a: float, b: float, points: float, share: float) -> bool:
    return abs(a - b) <= max(points, share * max(abs(a), abs(b)))


def join(recent: dict, long: dict) -> dict:
    """One country: the long series up to the first years in which both agree, the recent figures from there.

    The recent ones always count for the latest years, because they include the newest revisions.
    """
    shared = sorted(set(recent) & set(long))
    fits = [agree(recent[year], long[year], 1, 0.03) for year in shared]
    for i, year in enumerate(shared):
        if all(fits[i:i + 3]):  # three years in a row, or up to the end
            before = {y: v for y, v in long.items() if y < year}
            return {**before, **{y: v for y, v in recent.items() if y >= year}} if before else recent
    # They never meet: no mixture, and the recent figures unless they cover only a few years
    return recent if len(recent) >= ENOUGH_YEARS or len(recent) >= len(long) else long


def missing_years(base: dict, extra: dict) -> dict:
    """What extra adds to base, unless the two differ in the nearest year that both have."""
    out = {}
    for year in sorted(set(extra) - set(base)):
        shared = set(base) & set(extra)
        if shared:
            nearest = min(shared, key=lambda y: (abs(y - year), y))
            if not agree(base[nearest], extra[nearest], 2, 0.15):
                continue
        out[year] = extra[year]
    return out


def encode(series: dict) -> list:
    """As many digits as the app shows: two decimals below 10, otherwise one."""
    first, last = min(series), max(series)
    short = lambda v: round(v, 2 if abs(v) < 10 else 1)
    return [first] + [short(series[y]) if y in series else None for y in range(first, last + 1)]


def main() -> None:
    places = set(json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"]) - {"WLD"}
    groups = {g["id"]: g["members"].split() for g in json.loads((DATA / "groups.json").read_text(encoding="utf-8")) if g["id"] in GROUPS}
    weo, last, release = read_weo(fetch(WEO_API.format("+".join(WEO_SERIES.values()))), places | set(groups), groups)
    # The IMF's public finances of the G7 start in 2001: the app calculates the same figures from 1980.
    # Inflation in the EU and the euro area comes from the World Bank.
    of_groups = {name: {g: encode(weo[code][g]) for g in (("G7",) if name == "inflation" else ("EMU", "EUU"))}
                 for name, code in WEO_SERIES.items()}
    recent = {name: {iso3: years for iso3, years in weo[code].items() if iso3 in places} for name, code in WEO_SERIES.items()}
    # A country's budget figures end together; its debt can end earlier
    end_of = lambda name: {iso3: year for (code, iso3), year in last.items()
                           if year and code == WEO_SERIES["debt" if name == "debt" else "spending"]}
    long = {name: read_fpp(fetch(FPP_API.format(code)), places, end_of(name)) for name, code in FPP_SERIES.items()}
    for name, series in long.items():
        indicator = FPP_COVERAGE["debt" if name == "debt" else "budget"]
        whole_since = read_coverage(*(fetch(FPP_COVERAGE_API.format(indicator, kind)) for kind in ("data", "metadata")))
        for iso3, years in series.items():
            series[iso3] = {y: v for y, v in years.items() if y >= whole_since.get(iso3, 0)}
    long["balance"] = {iso3: {y: revenue[y] - long["spending"][iso3][y] for y in revenue if y in long["spending"].get(iso3, {})}
                       for iso3, revenue in long["revenue"].items()}

    metrics = {}
    for name in ("debt", "balance", "spending", "revenue", "interest"):
        a, b = recent.get(name, {}), long.get(name, {})
        joined = {iso3: join(a.get(iso3, {}), b.get(iso3, {})) for iso3 in sorted(set(a) | set(b))}
        for iso3, years in joined.items():
            start = IMPLAUSIBLE.get((name, iso3), 0)
            joined[iso3] = {y: v for y, v in years.items() if y >= start}
        metrics[name] = {iso3: encode(years) for iso3, years in joined.items() if years}

    world_bank = defaultdict(dict)
    for row in json.loads(fetch(INFLATION_API))[1]:
        if row["value"] is not None:
            world_bank[row["countryiso3code"]][int(row["date"])] = row["value"]
    gaps = {iso3: missing_years(world_bank.get(iso3, {}), years) for iso3, years in sorted(recent["inflation"].items())}
    metrics["inflation"] = {iso3: encode(years) for iso3, years in gaps.items() if years}

    weo_credit = WEO_CREDIT.format(f"{release:%B %Y}")
    both = f"{weo_credit}; earlier years: {FPP_CREDIT.partition(', ')[2]}"
    credits = {**dict.fromkeys(metrics, both), "interest": FPP_CREDIT, "inflation": weo_credit}
    built = date.today().isoformat()
    (DATA / "imf.json").write_text(json.dumps({"meta": {"built": built, "sources": credits}, "metrics": metrics, "groups": of_groups},
                                              separators=(",", ":")) + "\n", encoding="utf-8")
    for name, countries in metrics.items():
        values = [v for _, *series in countries.values() for v in series if v is not None]
        print(f"{name:10s}{len(countries):4d} countries, {len(values):6d} values, median {statistics.median(values):.1f}, "
              f"{min(s[0] for s in countries.values())}-{max(s[0] + len(s) - 2 for s in countries.values())}")


if __name__ == "__main__":
    main()
