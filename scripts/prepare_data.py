"""Turn the raw downloads (raw/) into the compact data/indicators.json.

Each series is stored as metrics[key][iso3] = [first_year, v0, v1, ...], with null for
missing years. Values are in storage units (see STORE); src/js/*_metrics.js holds the
matching "scale" that converts them back.

What the main source lacks comes from data/imf.json (GDP) and data/un.json (population, health):
"filled" says for which places and years, so that the app can credit and explain it.
"""
import csv
import json
import math
from collections import defaultdict

from common import DATA, OWID_CODE_FIX, RAW, YEAR_MAX, YEAR_MIN, clean_citation
from un_projections import UN_FILE, EditionChanged, find_limits, read_un, recorded_only

NAME_CLEANUP = {
    "Hong Kong SAR, China": "Hong Kong", "Macao SAR, China": "Macao",
    "Micronesia, Fed. Sts.": "Micronesia", "St. Lucia": "Saint Lucia",
    "St. Kitts and Nevis": "Saint Kitts & Nevis", "St. Vincent and the Grenadines": "Saint Vincent & Grenadines",
    "St. Martin (French part)": "Saint Martin", "Virgin Islands (U.S.)": "US Virgin Islands",
    "Sao Tome and Principe": "São Tomé & Príncipe", "Curacao": "Curaçao",
    "Turkiye": "Turkey", "Cabo Verde": "Cape Verde", "Faroe Islands": "Faroe Islands",
}

# Taiwan's child mortality stops in 2010 there; data/un.json has all the years. Vatican City: only the population
NOT_IN_CHARTS = {"VAT"}

REGIONS = [
    "East Asia & Pacific", "Europe & Central Asia", "Latin America & Caribbean",
    "Middle East, North Africa, Afghanistan & Pakistan", "North America", "South Asia",
    "Sub-Saharan Africa",
]
REGION_SHORT = {
    "Middle East, North Africa, Afghanistan & Pakistan": "Middle East, N. Africa, Afg. & Pak.",
}

# The World Bank's data has no three-letter code for these
WB_INCOME_GROUPS = {"XD": "HIC", "XT": "UMC", "XN": "LMC", "XM": "LIC"}

# Shown in the app as data credits; {chart-name} becomes that chart's current citation
SOURCES = {
    "fertility": "World Bank WDI SP.DYN.TFRT.IN{no-projections}",
    "population": "World Bank WDI SP.POP.TOTL{no-projections}",
    "gdp": "World Bank WDI NY.GDP.MKTP.CD (current US$)",
    "gdp_real": "World Bank WDI NY.GDP.MKTP.KD (constant 2015 US$)",
    "gdp_ppp": "World Bank WDI NY.GDP.MKTP.PP.KD (PPP, constant 2021 int'l $)",
    "gdppc": "World Bank WDI NY.GDP.PCAP.KD (constant 2015 US$)",
    "gdppc_nom": "World Bank WDI NY.GDP.PCAP.CD (current US$)",
    "gdppc_ppp": "World Bank WDI NY.GDP.PCAP.PP.KD (PPP, constant 2021 int'l $)",
    "u5mr": "{child-mortality} via Our World in Data",
    "lifeexp": "World Bank WDI SP.DYN.LE00.IN{no-projections}",
    "hdi": "{human-development-index} via Our World in Data",
    "medage": "{median-age} via Our World in Data",
}


def round_sig(x: float, sig: int) -> float:
    if x == 0:
        return 0
    digits = sig - int(math.floor(math.log10(abs(x)))) - 1
    value = round(x, digits)
    return int(value) if digits <= 0 else value


# Rounding and storage units per series
STORE = {
    "fertility": lambda v: round(v, 2),
    "population": lambda v: round(v / 1e3) if v >= 1e3 else round(v / 1e3, 3),  # thousands
    "gdp": lambda v: round_sig(v / 1e6, 4),             # US$ millions (nominal)
    "gdp_real": lambda v: round_sig(v / 1e6, 4),        # constant 2015 US$ millions
    "gdp_ppp": lambda v: round_sig(v / 1e6, 4),         # PPP constant 2021 int'l $ millions
    "gdppc": lambda v: round(v),                        # constant 2015 US$ (real)
    "gdppc_nom": lambda v: round(v),                    # current US$
    "gdppc_ppp": lambda v: round(v),                    # PPP constant 2021 int'l $
    "u5mr": lambda v: round(v, 1),                      # per 1,000 live births
    "lifeexp": lambda v: round(v, 1),
    "hdi": lambda v: round(v, 3),
    "medage": lambda v: round(v, 1),
}



def read_wb(name: str) -> list:
    return json.loads((RAW / f"wb_{name}.json").read_text(encoding="utf-8"))[1]


def load_wb(code: str, universe: set) -> dict:
    """World Bank indicator -> {iso3: {year: value}}."""
    out = defaultdict(dict)
    for row in read_wb(code):
        iso3, year = row["countryiso3code"] or WB_INCOME_GROUPS.get(row["country"]["id"]), int(row["date"])
        if row["value"] is not None and iso3 in universe and YEAR_MIN <= year <= YEAR_MAX:
            out[iso3][year] = float(row["value"])
    return out


def owid_rows(chart: str, column: str, factor: float):
    with open(RAW / f"owid_{chart}.csv", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if row.get(column) and YEAR_MIN <= int(row["year"]) <= YEAR_MAX:
                yield row["entity"], row["code"], int(row["year"]), float(row[column]) * factor


def load_owid(chart: str, column: str, universe: set, factor: float = 1.0) -> dict:
    """Our World in Data chart -> {iso3: {year: value}}."""
    out = defaultdict(dict)
    for _, code, year, value in owid_rows(chart, column, factor):
        iso3 = OWID_CODE_FIX.get(code, code)
        if iso3 in universe:
            out[iso3][year] = value
    return out


def load_owid_entities(chart: str, column: str, factor: float = 1.0) -> dict:
    """The same by name, for groups of countries: {name: {year: value}}."""
    out = defaultdict(dict)
    for name, _, year, value in owid_rows(chart, column, factor):
        out[name][year] = value
    return out


def load_names(wb_countries: list) -> dict:
    """All World Bank economies, preferring the display names in data/countries.json."""
    names = {c["id"]: NAME_CLEANUP.get(c["name"], c["name"]) for c in wb_countries}
    own = json.loads((DATA / "countries.json").read_text(encoding="utf-8"))
    names.update(own)
    names.update({"XKX": "Kosovo", "TWN": "Taiwan", "VAT": "Vatican City", "WLD": "World"})
    return names


def projection_limits(universe: set) -> dict:
    """Where the UN's projections begin; keeps the previous limits if the UN's edition has changed."""
    try:
        return find_limits(read_wb("catalogue"), lambda code: load_wb(code, universe), read_un(RAW / UN_FILE))
    except EditionChanged as err:
        print(f"::warning::{err}. The previous limits stay in use.")
        return json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["lastRecorded"]


def load_series(universe: set, limits: dict) -> dict:
    def wb(code):
        return recorded_only(load_wb(code, universe), limits.get(code))

    def owid(chart, column, factor=1.0):
        return load_owid(chart, column, universe - NOT_IN_CHARTS, factor)

    return {
        "fertility": wb("SP.DYN.TFRT.IN"),
        "population": wb("SP.POP.TOTL"),
        "gdp": wb("NY.GDP.MKTP.CD"),
        "gdp_real": wb("NY.GDP.MKTP.KD"),
        "gdp_ppp": wb("NY.GDP.MKTP.PP.KD"),
        "gdppc": wb("NY.GDP.PCAP.KD"),
        "gdppc_nom": wb("NY.GDP.PCAP.CD"),
        "gdppc_ppp": wb("NY.GDP.PCAP.PP.KD"),
        # OWID gives deaths per 100 live births -> convert to per 1,000
        "u5mr": owid("child-mortality", "child_mortality_rate", factor=10.0),
        "lifeexp": wb("SP.DYN.LE00.IN"),
        "hdi": owid("human-development-index", "hdi__sex_total"),
        "medage": owid("median-age", "median_age__sex_all__age_all__variant_estimates"),
    }


def encode(series: dict, store) -> list:
    first, last = min(series), max(series)
    return [first] + [store(series[y]) if y in series else None for y in range(first, last + 1)]


def decode(packed: list) -> dict:
    first, *values = packed
    return {first + i: v for i, v in enumerate(values) if v is not None}


def ranges(years) -> list:
    """[2000, 2001, 2002, 2005] -> [[2000, 2002], [2005, 2005]]"""
    out = []
    for year in sorted(years):
        if out and year == out[-1][1] + 1:
            out[-1][1] = year
        else:
            out.append([year, year])
    return out


def fill_gaps(metrics: dict, source: dict) -> dict:
    """Add to metrics what another source has; returns {indicator: {place: ranges of the years added}}."""
    filled = {}
    for key, places in source["built_in"].items():
        for iso3, packed in places.items():
            own, extra = decode(metrics[key].get(iso3, [0])), decode(packed)
            if iso3 in source.get("replaced", ()):
                own = {} if not own or max(own) < max(extra) else own
            added = {year: v for year, v in extra.items() if year not in own}
            if own and iso3 in source.get("replaced", ()) or not added:
                continue
            metrics[key][iso3] = encode({**own, **added}, lambda v: v)
            filled.setdefault(key, {})[iso3] = ranges(added)
    return filled


def load_catalogue() -> dict:
    """World Bank indicator catalogue for the Custom picker: [code, name, [topic indices]]."""
    raw = read_wb("catalogue")

    def topics_of(item):
        return {t["value"].strip() for t in item.get("topics") or [] if t.get("value")}

    topics = sorted(set().union(*map(topics_of, raw)))
    index = {topic: i for i, topic in enumerate(topics)}
    rows = [[i["id"], i["name"].strip(), sorted(index[t] for t in topics_of(i))] for i in raw]
    return {"topics": topics, "list": sorted(rows, key=lambda r: r[1].lower())}


def credits(limits: dict) -> dict:
    def citation(chart):
        meta = json.loads((RAW / f"owid_{chart}.json").read_text(encoding="utf-8"))
        return clean_citation(next(iter(meta["columns"].values()))["citationShort"])

    charts = {c: citation(c) for c in ("child-mortality", "human-development-index", "median-age")}
    charts["no-projections"] = f", without UN projections (after {limits['SP.POP.TOTL'][0]})"
    return {key: text.format(**charts) for key, text in SOURCES.items()}


def main() -> None:
    wb_countries = [c for c in read_wb("countries") if c["region"]["id"] != "NA"]
    names = load_names(wb_countries)
    region_of = {c["id"]: REGIONS.index(c["region"]["value"].strip()) for c in wb_countries}
    region_of["TWN"] = REGIONS.index("East Asia & Pacific")
    region_of["VAT"] = REGIONS.index("Europe & Central Asia")

    limits = projection_limits(set(names))
    metrics = {key: {iso3: encode(values, STORE[key]) for iso3, values in sorted(countries.items())}
               for key, countries in load_series(set(names), limits).items()}
    others = {by: json.loads((DATA / f"{by}.json").read_text(encoding="utf-8")) for by in ("imf", "un")}
    filled = {by: fill_gaps(metrics, source) for by, source in others.items()}
    metrics = {key: dict(sorted(countries.items())) for key, countries in metrics.items()}
    used = sorted(set().union(*metrics.values()))

    bundle = {
        "regions": [REGION_SHORT.get(r, r) for r in REGIONS],
        "wdi": load_catalogue(),
        "meta": {"built": (RAW / "fetched_on.txt").read_text().strip(), "sources": credits(limits),
                 "others": {"imf": others["imf"]["meta"]["gaps"], "un": others["un"]["meta"]["source"]}},
        "names": {iso3: names[iso3] for iso3 in used},
        "regionOf": {iso3: region_of[iso3] for iso3 in used if iso3 in region_of},
        "lastRecorded": limits,
        "filled": filled,
        "metrics": metrics,
    }
    out = DATA / "indicators.json"
    out.write_text(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    for key, countries in metrics.items():
        last = max(v[0] + len(v) - 2 for v in countries.values())
        print(f"{key:11s} {len(countries):3d} countries, up to {last}; "
              + "; ".join(f"from the {by.upper()}: {' '.join(places[key])}" for by, places in filled.items() if key in places))


if __name__ == "__main__":
    main()
