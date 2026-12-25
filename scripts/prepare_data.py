"""Turn the raw downloads (raw/) into the compact data/indicators.json.

Each series is stored as metrics[key][iso3] = [first_year, v0, v1, ...], with null for
missing years. Values are in storage units (see STORE); src/js/*_metrics.js holds the
matching "scale" that converts them back.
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

# Too few people for anything else: the UN assumes a fertility rate of exactly 1 in every year
POPULATION_ONLY = {"VAT"}

# Shown in the app as data credits; {chart-name} becomes that chart's current citation
SOURCES = {
    "fertility": "World Bank WDI SP.DYN.TFRT.IN{no-projections}; Taiwan: UN WPP via OWID",
    "population": "World Bank WDI SP.POP.TOTL{no-projections}; Taiwan and Vatican City: UN WPP via OWID",
    "gdp": "World Bank WDI NY.GDP.MKTP.CD (current US$)",
    "gdp_real": "World Bank WDI NY.GDP.MKTP.KD (constant 2015 US$)",
    "gdp_ppp": "World Bank WDI NY.GDP.MKTP.PP.KD (PPP, constant 2021 int'l $)",
    "gdppc": "World Bank WDI NY.GDP.PCAP.KD (constant 2015 US$)",
    "gdppc_nom": "World Bank WDI NY.GDP.PCAP.CD (current US$)",
    "gdppc_ppp": "World Bank WDI NY.GDP.PCAP.PP.KD (PPP, constant 2021 int'l $)",
    "u5mr": "{child-mortality} via Our World in Data",
    "lifeexp": "World Bank WDI SP.DYN.LE00.IN{no-projections}; Taiwan: UN WPP via OWID",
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


def with_fallback(primary: dict, fallback: dict) -> dict:
    """Add whole series for countries absent from the primary source (e.g. Taiwan)."""
    return {**fallback, **primary}


def load_names(wb_countries: list) -> dict:
    """All World Bank economies, preferring the display names in data/countries.json."""
    names = {c["id"]: NAME_CLEANUP.get(c["name"], c["name"]) for c in wb_countries}
    own = json.loads((DATA / "countries.json").read_text(encoding="utf-8"))
    names.update(dict(own.values()))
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

    def owid(chart, column, factor=1.0, places=universe - POPULATION_ONLY):
        return load_owid(chart, column, places, factor)

    return {
        "fertility": with_fallback(wb("SP.DYN.TFRT.IN"), owid("children-born-per-woman", "fertility_rate_hist")),
        "population": with_fallback(wb("SP.POP.TOTL"), owid("population", "population_historical", places=universe)),
        "gdp": wb("NY.GDP.MKTP.CD"),
        "gdp_real": wb("NY.GDP.MKTP.KD"),
        "gdp_ppp": wb("NY.GDP.MKTP.PP.KD"),
        "gdppc": wb("NY.GDP.PCAP.KD"),
        "gdppc_nom": wb("NY.GDP.PCAP.CD"),
        "gdppc_ppp": wb("NY.GDP.PCAP.PP.KD"),
        # OWID gives deaths per 100 live births -> convert to per 1,000
        "u5mr": owid("child-mortality", "child_mortality_rate", factor=10.0),
        "lifeexp": with_fallback(wb("SP.DYN.LE00.IN"), owid("life-expectancy", "life_expectancy_0")),
        "hdi": owid("human-development-index", "hdi__sex_total"),
        "medage": owid("median-age", "median_age__sex_all__age_all__variant_estimates"),
    }


def encode(series: dict, store) -> list:
    first, last = min(series), max(series)
    return [first] + [store(series[y]) if y in series else None for y in range(first, last + 1)]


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
    used = sorted(set().union(*metrics.values()))

    bundle = {
        "regions": [REGION_SHORT.get(r, r) for r in REGIONS],
        "wdi": load_catalogue(),
        "meta": {"built": (RAW / "fetched_on.txt").read_text().strip(), "sources": credits(limits)},
        "names": {iso3: names[iso3] for iso3 in used},
        "regionOf": {iso3: region_of[iso3] for iso3 in used if iso3 in region_of},
        "lastRecorded": limits,
        "metrics": metrics,
    }
    out = DATA / "indicators.json"
    out.write_text(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    for key, countries in metrics.items():
        last = max(v[0] + len(v) - 2 for v in countries.values())
        print(f"{key:11s} {len(countries):3d} countries, up to {last}")


if __name__ == "__main__":
    main()
