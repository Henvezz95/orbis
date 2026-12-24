"""Find the UN projections among the World Bank's population figures.

For countries without recent statistics of their own, the World Bank shows the United Nations'
World Population Prospects. Each edition has estimates up to the year before it, and projections
after that; the World Bank does not mark which is which. The app shows recorded years only, so
prepare_data.py stores, for each indicator, the last estimated year and the places that have
statistics of their own; everybody else's later values are left out, here and in the browser.
"""
import csv
import gzip
import re
from collections import defaultdict
from pathlib import Path

# When the UN publishes a new edition and the World Bank starts using it, change this
UN_EDITION = 2024
UN_FILE = f"WPP{UN_EDITION}_Demographic_Indicators_Medium.csv.gz"
UN_URL = ("https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/" + UN_FILE)
LAST_ESTIMATE = UN_EDITION - 1

# World Bank code -> column of the UN file, factor and rounding difference. Some places have their
# own statistics for these; the other indicators based on the UN's figures follow the UN everywhere.
COMPARED = {
    "SP.POP.TOTL": ("TPopulation1July", 1000, 2),
    "SP.DYN.TFRT.IN": ("TFR", 1, 0.0011),
    "SP.DYN.LE00.IN": ("LEx", 1, 0.0011),
    "SP.DYN.LE00.FE.IN": ("LExFemale", 1, 0.0011),
    "SP.DYN.LE00.MA.IN": ("LExMale", 1, 0.0011),
    "SP.DYN.CBRT.IN": ("CBR", 1, 0.0011),
    "SP.DYN.CDRT.IN": ("CDR", 1, 0.0011),
    "SP.DYN.AMRT.FE": ("Q1560Female", 1, 0.0011),
    "SP.DYN.AMRT.MA": ("Q1560Male", 1, 0.0011),
}
# Purely from the UN: shows whether the World Bank still uses this edition
CONTROL = ("SM.POP.NETM", ("NetMigrations", 1000, 2))
# Calculated by the World Bank from the total population
FOLLOW_POPULATION = ("SP.POP.GROW", "EN.POP.DNST", "SP.URB.TOTL", "SP.URB.GROW", "SP.RUR.TOTL", "SP.RUR.TOTL.ZG")
WB_CODES = [CONTROL[0], *COMPARED]

COMPARED_YEARS = range(LAST_ESTIMATE - 2, LAST_ESTIMATE + 1)
WORLD = "WLD"  # a sum that includes projections


class EditionChanged(Exception):
    pass


def read_un(path: Path) -> dict:
    """{iso3: {year: row}} for the last estimated years."""
    out = defaultdict(dict)
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["ISO3_code"] and int(row["Time"]) in COMPARED_YEARS:
                out[row["ISO3_code"]][int(row["Time"])] = row
    return out


def follows_un(values: dict, un_rows: dict, rule: tuple) -> bool | None:
    """Are all the last estimated years equal to the UN's? One equal year can be a coincidence."""
    column, factor, tolerance = rule
    pairs = [(values[y], float(un_rows[y][column]) * factor)
             for y in COMPARED_YEARS if y in values and y in un_rows and un_rows[y][column]]
    return all(abs(a - b) <= tolerance for a, b in pairs) if pairs else None


def places_with_own_data(series: dict, un: dict, rule: tuple, min_share: float, code: str) -> list:
    """Places whose values are not the UN's; fails if too few are, as with another edition."""
    follows = {iso3: follows_un(values, un.get(iso3, {}), rule) for iso3, values in series.items() if iso3 != WORLD}
    known = [f for f in follows.values() if f is not None]
    if not known or sum(known) < min_share * len(known):
        raise EditionChanged(f"{code}: only {sum(known)} of {len(known)} places have the values of the UN's "
                             f"{UN_EDITION} edition; is there a new one? See UN_EDITION in scripts/un_projections.py")
    return sorted(iso3 for iso3, same in follows.items() if same is False and max(series[iso3]) > LAST_ESTIMATE)


def find_limits(catalogue: list, load_wb, un: dict) -> dict:
    """{code: [last recorded year, places with later recorded years]}, for indicators with projections."""
    places_with_own_data(load_wb(CONTROL[0]), un, CONTROL[1], 0.95, CONTROL[0])
    limits = {}
    for item in catalogue:
        source = item.get("sourceOrganization") or ""
        cities = re.search(r"World Urbanization Prospects (20\d\d)", source)
        if "World Population Prospects" in source:
            limits[item["id"]] = [LAST_ESTIMATE]
        elif cities:  # estimates up to the year of the edition itself
            limits[item["id"]] = [int(cities[1])]
    for code, rule in COMPARED.items():
        limits[code] = [LAST_ESTIMATE, " ".join(places_with_own_data(load_wb(code), un, rule, 0.5, code))]
    for code in FOLLOW_POPULATION:
        limits[code] = limits["SP.POP.TOTL"]
    return dict(sorted(limits.items()))


def recorded_only(series: dict, limit: list | None) -> dict:
    """Leave out the projections of one indicator: {iso3: {year: value}}."""
    if not limit:
        return series
    last, own = limit[0], set(limit[1].split()) if len(limit) > 1 else set()
    kept = {iso3: values if iso3 in own else {y: v for y, v in values.items() if y <= last}
            for iso3, values in series.items()}
    return {iso3: values for iso3, values in kept.items() if values}
