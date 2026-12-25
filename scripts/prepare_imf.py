"""Download the IMF's public finance figures, and what the World Bank lacks, and write data/imf.json.

Usage: python scripts/prepare_imf.py      # after a new World Economic Outlook, in April and October

Two datasets are combined, both in % of GDP:
- World Economic Outlook (WEO): almost every country since about 1980. It also holds estimates
  and forecasts; the IMF names the last recorded year of every series, and later ones are dropped.
- Public Finances in Modern History (FPP): 151 countries, with longer series and no forecasts.
A country's line follows FPP until the two agree, and the newer WEO from there on.

For some countries FPP starts with the central government alone and later includes the regions and
the municipalities (France in 1978: from 21 to 45%). Only the years after that change are used.
FPP's own markers say when it happens; Our World in Data publishes them as separate series.

GDP, inflation, growth, unemployment and the current account come from the World Bank in the app. Here
is only what it lacks, taken from the WEO: Taiwan, the years after 2015 in South Sudan, and so on.
Afterwards run prepare_data.py and prepare_groups.py.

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
from prepare_data import STORE
from prepare_data import encode as encode_built_in

WEO_API = "https://api.imf.org/external/sdmx/2.1/data/IMF.RES,WEO/.{}.A"
FPP_API = "https://www.imf.org/external/datamapper/api/v1/{}"
FPP_COVERAGE_API = "https://api.ourworldindata.org/v1/indicators/{}.{}.json"
FPP_COVERAGE = {"budget": 1270198, "debt": 1270199}  # 1 = whole government, 0 = central government
WORLD_BANK_API = "https://api.worldbank.org/v2/country/all/indicator/{}" + f"?format=json&per_page=20000&date={YEAR_MIN}:{YEAR_MAX}"
CODE_FIX = {"KOS": "XKX", "WBG": "PSE", "G119": "G7", "G163": "EMU", "G998": "EUU"}
GROUPS = ("G7", "EMU", "EUU")  # the IMF's groups with the same members as in data/groups.json

WEO_SERIES = {"debt": "GGXWDG_NGDP", "balance": "GGXCNL_NGDP", "spending": "GGX_NGDP",
              "revenue": "GGR_NGDP", "inflation": "PCPIPCH", "growth": "NGDP_RPCH", "unemployment": "LUR",
              "current_account": "BCA_NGDPD"}
GDP_SERIES = {"gdp": "NGDPD", "gdppc_nom": "NGDPDPC", "gdp_real": "NGDP_R", "gdppc": "NGDPRPC", "gdppc_ppp": "NGDPRPPPPC"}
# What the World Bank lacks: its code for the same indicator
FILLED = {"inflation": "FP.CPI.TOTL.ZG", "growth": "NY.GDP.MKTP.KD.ZG", "growth_per_person": "NY.GDP.PCAP.KD.ZG",
          "unemployment": "SL.UEM.TOTL.ZS", "current_account": "BN.CAB.XOKA.GD.ZS"}
FILLED_GDP = {"gdp": "NY.GDP.MKTP.CD", "gdppc_nom": "NY.GDP.PCAP.CD", "gdp_real": "NY.GDP.MKTP.KD", "gdppc": "NY.GDP.PCAP.KD",
              "gdp_ppp": "NY.GDP.MKTP.PP.KD", "gdppc_ppp": "NY.GDP.PCAP.PP.KD"}
# The two define unemployment differently: the IMF only for places that the World Bank does not have
WHOLE_PLACES_ONLY = {"unemployment"}
REAL_GDP_YEAR = 2015  # of the prices and exchange rates in the World Bank's real GDP

# The World Bank stops in 2015, before the currency lost 95% of its value, and the two do not match:
# all the years are the IMF's
REPLACED = {"SSD"}
# The IMF's figures are for the internationally recognised government's territory, less than half of the people
PART_OF_THE_COUNTRY = {"YEM"}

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


def missing_levels(base: dict, extra: dict, same_unit: bool) -> dict:
    """The same for amounts such as GDP. In another unit, extra gives the growth from the nearest year of base."""
    out = {}
    for year in sorted(set(extra) - set(base)):
        nearest = sorted(set(base) & set(extra), key=lambda y: abs(y - year))[:2]
        ratios = [base[y] / extra[y] for y in nearest]
        grow_alike = ratios and max(ratios) <= 1.1 * min(ratios)
        if grow_alike and (not same_unit or agree(ratios[0], 1, 0, 0.1)):
            out[year] = extra[year] * (1 if same_unit else ratios[0])
    return out


def missing_gdp(weo: dict, world_bank) -> dict:
    """{indicator: {iso3: {year: value}}}: GDP and GDP per person where the World Bank has none."""
    values = {name: dict(weo[code]) for name, code in GDP_SERIES.items()}
    # The IMF has real GDP only in national currency, and no total at constant PPP
    values["gdp_ppp"] = {iso3: {y: v * values["gdp"][iso3][y] / values["gdppc_nom"][iso3][y] for y, v in years.items()
                                if y in values["gdp"].get(iso3, {}) and y in values["gdppc_nom"].get(iso3, {})}
                         for iso3, years in values["gdppc_ppp"].items()}
    out = {}
    for name, code in FILLED_GDP.items():
        nominal = {"gdp_real": "gdp", "gdppc": "gdppc_nom"}.get(name)
        own = world_bank(code)
        start = min(min(years) for years in own.values())  # 1990 for PPP: no earlier years for single places
        out[name] = {}
        for iso3, years in sorted(values[name].items()):
            if iso3 in PART_OF_THE_COUNTRY:
                continue
            years = {y: v for y, v in years.items() if y >= start}
            if own.get(iso3) and iso3 not in REPLACED:
                added = missing_levels(own[iso3], years, same_unit=not nominal)
            elif nominal:
                rate = values[nominal][iso3].get(REAL_GDP_YEAR, 0) / years.get(REAL_GDP_YEAR, float("inf"))
                added = {y: v * rate for y, v in years.items() if rate}
            else:
                added = years
            if added:
                out[name][iso3] = added
    return out


def encode(series: dict) -> list:
    """As many digits as the app shows: two decimals below 10, otherwise one."""
    first, last = min(series), max(series)
    short = lambda v: round(v, 2 if abs(v) < 10 else 1)
    return [first] + [short(series[y]) if y in series else None for y in range(first, last + 1)]


def world_bank(code: str) -> dict:
    """{iso3: {year: value}}"""
    out = defaultdict(dict)
    for row in json.loads(fetch(WORLD_BANK_API.format(code), lambda body: body.startswith(b"[") and len(json.loads(body)) == 2))[1]:
        if row["value"] is not None:
            out[row["countryiso3code"]][int(row["date"])] = row["value"]
    return out


def main() -> None:
    places = set(json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"]) - {"WLD"}
    groups = {g["id"]: g["members"].split() for g in json.loads((DATA / "groups.json").read_text(encoding="utf-8")) if g["id"] in GROUPS}
    codes = [*WEO_SERIES.values(), *GDP_SERIES.values()]
    weo, last, release = read_weo(fetch(WEO_API.format("+".join(codes))), places | set(groups), groups)
    # The IMF's public finances of the G7 start in 2001: the app calculates the same figures from 1980.
    # Inflation in the EU and the euro area comes from the World Bank.
    of_groups = {name: {g: encode(weo[code][g]) for g in (("G7",) if name == "inflation" else ("EMU", "EUU"))}
                 for name, code in WEO_SERIES.items() if name in ("debt", "balance", "spending", "revenue", "inflation")}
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

    per_person = weo[GDP_SERIES["gdppc"]]
    recent["growth_per_person"] = {iso3: {y: 100 * (v / years[y - 1] - 1) for y, v in years.items() if y - 1 in years}
                                   for iso3, years in per_person.items() if iso3 in places}
    gaps = {}
    for name, code in FILLED.items():
        own = world_bank(code)
        added = {iso3: {} if (name in WHOLE_PLACES_ONLY and iso3 in own) or (name != "inflation" and iso3 in PART_OF_THE_COUNTRY)
                 else missing_years(own.get(iso3, {}), years) for iso3, years in sorted(recent[name].items())}
        gaps[name] = {iso3: encode(years) for iso3, years in added.items() if years}
    built_in = {name: {iso3: encode_built_in(years, STORE[name]) for iso3, years in series.items()}
                for name, series in missing_gdp({code: {iso3: years for iso3, years in weo[code].items() if iso3 in places}
                                                 for code in GDP_SERIES.values()}, world_bank).items()}

    weo_credit = WEO_CREDIT.format(f"{release:%B %Y}")
    both = f"{weo_credit}; earlier years: {FPP_CREDIT.partition(', ')[2]}"
    credits = {**dict.fromkeys(metrics, both), "interest": FPP_CREDIT, **dict.fromkeys(gaps, weo_credit)}
    built = date.today().isoformat()
    (DATA / "imf.json").write_text(json.dumps({
        "meta": {"built": built, "sources": credits, "gaps": weo_credit}, "metrics": metrics, "groups": of_groups,
        "gaps": gaps, "replaced": sorted(REPLACED), "built_in": built_in,
    }, separators=(",", ":")) + "\n", encoding="utf-8")
    for name, countries in {**metrics, **gaps, **built_in}.items():
        values = [v for _, *series in countries.values() for v in series if v is not None]
        print(f"{name:18s}{len(countries):4d} countries, {len(values):6d} values, median {statistics.median(values):.1f}, "
              f"{min(s[0] for s in countries.values())}-{max(s[0] + len(s) - 2 for s in countries.values())}")


if __name__ == "__main__":
    main()
