"""Download regional statistics from the OECD and write data/world_regions.json.

Covers the OECD's large regions (states, provinces, groups of prefectures, ...) of member and
partner countries, plus the national totals from the same tables. Empty cells stay missing.
Projections, "not regionalised" remainders and values known to be wrong are left out.
"""
import csv
import io
import json
import time
from collections import Counter, defaultdict
from datetime import date

from common import DATA, YEAR_MAX, fetch
from prepare_regions import pack

# The latest version of a table; the two empty places are the reference area and the type of territory
API = "https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,{table}/A.TL2+CTRY...{selection}"
QUERY = "?dimensionAtObservation=AllDimensions&format=csvfilewithlabels"
START = 1995  # earlier years cover few countries, with other borders and definitions

# key: (table, selection of its remaining dimensions, plausible range,
#       how far a national figure may be from the average of its regions)
INDICATORS = {
    "oe_gdppc": ("DSD_REG_ECO@DF_GDP", "GDP._T.V.USD_PS", (50, 400_000), None),
    "oe_gdp": ("DSD_REG_ECO@DF_GDP", "GDP._T.V.USD", (1e6, 1e14), None),
    "oe_income": ("DSD_REG_ECO@DF_INC", "B6N._T.V.USD_PPP_PS", (300, 200_000), 0.25),
    "oe_unemployment": ("DSD_REG_LAB@DF_RATES", "UNE_RATE.Y_GT15._T.PT_LF_SUB", (0.1, 75), 0.25),
    "oe_degree": ("DSD_REG_EDU@DF_ATTAIN", ".Y25T64._T.ISCED11_5T8.MEAN.", (1, 95), 0.15),
    "oe_patents": ("DSD_REG_INNOV@DF_PAT", ".PRIORITY.PCT_PAT.INVENTOR._T._Z._Z._Z.10P6HB", (0, 3000), 0.3),
    "oe_population": ("DSD_REG_DEMO@DF_DENSITY", "POP._T._T.PS", (1000, 2e9), None),
    "oe_density": ("DSD_REG_DEMO@DF_DENSITY", "POP._T._T.PS_KM2", (0.01, 50_000), None),
    "oe_elderly": ("DSD_REG_DEMO@DF_POP_BROAD", "POP.Y_GE65._T.PT_POP", (0.5, 50), 0.1),
    "oe_fertility": ("DSD_REG_DEMO@DF_FERTILITY", "FERT_RATIO._T.F.BR_L_W", (0.5, 5), 0.1),
    "oe_life": ("DSD_REG_DEMO@DF_LIFE_EXP", "LFEXP.Y0._T.Y", (40, 95), 0.03),
    "oe_infant": ("DSD_REG_HEALTH@DF_STATUS", "MORT_INFANT.Y_LT1._T.DT_10P3BR_L", (0, 150), 0.25),
    "oe_homicides": ("DSD_REG_SOC@DF_SAFETY", "HOMIC._T._T.CS_10P5PS", (0, 250), 0.25),
    "oe_broadband": ("DSD_REG_SOC@DF_BROADBAND", "BB_ACC._Z._Z.PT_HH", (0.1, 100), 0.25),
    "oe_turnout": ("DSD_REG_SOC@DF_VOTER", "VOTERS_RATE._T._T.PT_POP_SUB", (5, 100), 0.25),
    "oe_pm25": ("DSD_REG_HEALTH@DF_RISK", "PM25_POP_EXP._Z._Z.MCG_M3", (0.5, 200), 0.25),
    "oe_ghg": ("DSD_REG_CLIM@DF_GHG", "GHG_REG_TOTAL.....T_CO2E", (100, 1e11), None),
}
# GDP at constant prices and at purchasing power parity: the OECD uses one deflator and one PPP per
# country and year, so the nominal figures and these factors give the same values in a third of the space
CONVERSIONS = {
    "real": ("DSD_REG_ECO@DF_GDP", "GDP._T.Q.USD_PPP_PS"),
    "ppp": ("DSD_REG_ECO@DF_GDP", "GDP._T.V.USD_PPP_PS"),
}
# Large numbers are stored in thousands or millions; the app multiplies them again ("scale")
STORED_IN = {"oe_population": 1e3, "oe_gdp": 1e6}
DIGITS = {"oe_ghg": 3, "oe_density": 3, "oe_patents": 3}  # significant digits; four for the others
LATEST_FROM = 2010  # series that end earlier are too old to compare with the others
# Smallest number of regions with data; fewer means that something changed at the source
MIN_REGIONS = 350

# (indicator, code of a region, or "ABC*" for a country and all its regions, first year, last year, reason)
KNOWN_ERRORS = [
    ("oe_population", "IN30", 2014, 9999, "Andhra Pradesh: includes Telangana again after their split"),
    ("oe_density", "IN30", 2014, 9999, "same"),
    ("oe_population", "IN11", 2016, 9999, "West Bengal: falls from 93 to 34 million, the figure of another state"),
    ("oe_density", "IN11", 2016, 9999, "same"),
    ("oe_population", "ID24", 0, 2014, "East Kalimantan: still includes North Kalimantan"),
    ("oe_density", "ID24", 0, 2014, "same"),
    ("oe_income", "NZ15", 0, 9999, "Gisborne: over three times the national income"),
    ("oe_turnout", "COL*", 2021, 2021, "Colombia: youth council vote, not a general election"),
    ("oe_degree", "COL*", 0, 2006, "Colombia: new survey in 2007, with figures almost twice as high"),
    ("oe_elderly", "CRI*", 2015, 2020, "Costa Rica: seems to count people over 60 in these years"),
    ("oe_elderly", "CRI*", 2023, 2024, "same"),
    ("oe_elderly", "TN1", 2016, 2016, "Grand Tunis: jumps to 12% for one year"),
]
for gdp in ("oe_gdp", "oe_gdppc"):
    KNOWN_ERRORS += [
        (gdp, "CHN", 0, 2003, "national GDP twice the sum of the provinces"),
        (gdp, "IDN*", 0, 2009, "GDP jumps by half in 2010, when the base year changed"),
        (gdp, "ID18", 2023, 9999, "Papua: only a part of the former province"),
        (gdp, "ID19", 2023, 9999, "West Papua: only a part of the former province"),
    ]

EXTRA = {"CY00": ("Cyprus", "CYP"), "MK00": ("North Macedonia", "MKD")}  # single regions without population data
LEFT_OUT = {"NO0B"}  # Svalbard and Jan Mayen: no statistics besides population


def download(spec: tuple, scaled: bool = False) -> tuple[dict, dict]:
    """{place: {year: value}} and {region code: (name, country)} from one OECD table."""
    table, selection = spec[:2]
    text = fetch(API.format(table=table, selection=selection) + QUERY, lambda body: b"OBS_VALUE" in body[:3000]).decode("utf-8-sig")
    values, places = defaultdict(dict), {}
    for row in csv.DictReader(io.StringIO(text)):
        code, year = row["REF_AREA"], int(row["TIME_PERIOD"])
        is_region = row["TERRITORIAL_LEVEL"] == "TL2"
        if is_region:
            if code.endswith("ZZ") or code in LEFT_OUT:
                continue
            places[code] = (row["Reference area"], row["COUNTRY"])
        if row["OBS_VALUE"] in ("", "NaN") or not START <= year <= YEAR_MAX:
            continue
        if year in values[code]:
            raise ValueError(f"{table} {selection}: two values for {code} in {year}; the selection is not specific enough")
        multiplier = 10 ** int(row["UNIT_MULT"]) if scaled else 1  # rates carry one too, already applied
        values[code][year] = float(row["OBS_VALUE"]) * multiplier
    return values, places


def is_known_error(key: str, code: str, country: str, year: int) -> bool:
    return any(k == key and first <= year <= last and c in (code, f"{country}*") for k, c, first, last, _ in KNOWN_ERRORS)


def drop_odd_totals(key: str, values: dict, countries: dict, population: dict, tolerance: float) -> None:
    """Remove national figures that contradict the average of their own regions."""
    members = defaultdict(list)
    for code in values:
        if code in countries:
            members[countries[code]].append(code)
    for country, codes in members.items():
        if country not in values or len(codes) < 2:
            continue
        compared, odd = 0, []
        for year, total in values[country].items():
            known = [c for c in codes if year in values[c] and year in population.get(c, {})]
            if len(known) < 0.9 * len(codes) or not total:
                continue
            people = sum(population[c][year] for c in known)
            average = sum(values[c][year] * population[c][year] for c in known) / people
            compared += 1
            if abs(average / total - 1) > tolerance:
                odd.append(year)
        if odd:
            doubtful = list(values[country]) if len(odd) > compared / 2 else odd
            print(f"  {key}: national figure of {country} left out for {len(doubtful)} years, e.g. {odd[:4]}")
            for year in doubtful:
                del values[country][year]


def report_jumps(key: str, values: dict, countries: dict) -> None:
    """List sudden changes, to be checked by hand and added to KNOWN_ERRORS when wrong."""
    limit = {"oe_population": 0.2, "oe_life": 0.06, "oe_elderly": 0.2, "oe_ghg": 0.8}.get(key, 0.6)
    found = []
    for code in set(values) & set(countries):
        years = sorted(values[code])
        found += [(abs(values[code][b] / values[code][a] - 1), code, b, values[code][a], values[code][b])
                  for a, b in zip(years, years[1:]) if values[code][a] and b - a <= 2
                  and abs(values[code][b] / values[code][a] - 1) > limit]
    for change, code, year, before, after in sorted(found, reverse=True)[:6]:
        print(f"    {code} {year}: {before:.4g} -> {after:.4g} ({change:+.0%})")


def conversion_factors(nominal: dict, converted: dict, countries: dict) -> dict:
    """{country: {year: converted / nominal}}, after checking that all its regions agree."""
    ratios = defaultdict(list)
    for code, series in nominal.items():
        for year, value in series.items():
            if value and year in converted.get(code, {}):
                ratios[countries.get(code, code), year].append(converted[code][year] / value)
    factors = defaultdict(dict)
    for (country, year), found in ratios.items():
        if max(found) / min(found) > 1.005:
            raise ValueError(f"GDP conversion differs between the regions of {country} in {year}")
        factors[country][year] = sorted(found)[len(found) // 2]
    return factors


def rounded_to(value: float, digits: int) -> float:
    """Significant digits; whole numbers above that size."""
    rounded = float(f"{value:.{digits}g}")
    return int(rounded) if rounded == int(rounded) else rounded


def main() -> None:
    names = json.loads((DATA / "world_region_names.json").read_text(encoding="utf-8"))
    europe = json.loads((DATA / "regions.json").read_text(encoding="utf-8"))["regions"]
    tables, places = {}, {}
    for key in INDICATORS:
        tables[key], found = download(INDICATORS[key], scaled=key in STORED_IN)
        if key == "oe_population":  # the other tables add outdated regions and parts of regions
            places = found
        time.sleep(3)  # the OECD limits the number of requests per hour

    converted = {}
    for name, spec in CONVERSIONS.items():
        converted[name], _ = download(spec)
        time.sleep(3)

    regions = {}
    for code, (label, country) in sorted(places.items()):
        regions[code] = {"name": label, "country": country}
    regions.update({code: {"name": name, "country": country} for code, (name, country) in EXTRA.items()})
    for code, region in regions.items():
        known = europe.get(code)
        if known and known["country"] == region["country"]:  # the same region as in the European list, so the same name
            words = {known["name"], known.get("alias", ""), region["name"]} - {known["name"], ""}
            region.update(name=known["name"], alias=" ".join(sorted(words)))
        region.update(names.get(code, {}))
        if not region.get("alias"):
            region.pop("alias", None)
    unknown = set(names) - set(regions)
    if unknown:
        raise ValueError(f"world_region_names.json has unknown codes: {sorted(unknown)}")
    countries = {code: r["country"] for code, r in regions.items()}
    per_country = Counter(countries.values())
    # A country that is a single region needs no separate national total
    kept = set(regions) | {c for c, n in per_country.items() if n > 1}

    conversions = {name: conversion_factors(tables["oe_gdppc"], values, countries) for name, values in converted.items()}

    for key, values in tables.items():
        low, high = INDICATORS[key][2]
        dropped = Counter()
        for code in list(values):
            country = countries.get(code, code)
            for year, value in list(values[code].items()):
                if not low <= value <= high:
                    dropped["implausible"] += 1
                elif is_known_error(key, code, country, year):
                    dropped["known errors"] += 1
                else:
                    continue
                del values[code][year]
            if code not in kept or not values[code]:
                del values[code]
            elif max(values[code]) < LATEST_FROM:
                dropped["outdated series"] += 1
                del values[code]
        print(f"{key}: {len(set(values) & set(regions))} regions{''.join(f', {n} {why} left out' for why, n in dropped.items())}")
        if dropped["implausible"] > 0.01 * sum(map(len, values.values())):
            raise ValueError(f"{key}: too many implausible values")
        report_jumps(key, values, countries)

    population = tables["oe_population"]
    for key, values in tables.items():
        if INDICATORS[key][3]:
            drop_odd_totals(key, values, countries, population, INDICATORS[key][3])
    # Emissions per person: the OECD publishes them for fewer regions, so they are worked out here
    tables["oe_ghg"] = {code: {y: v / population[code][y] for y, v in series.items() if y in population.get(code, {})}
                        for code, series in tables["oe_ghg"].items()}

    metrics = {}
    for key, values in tables.items():
        metrics[key] = {code: pack({y: rounded_to(v / STORED_IN.get(key, 1), DIGITS.get(key, 4)) for y, v in series.items()}) for code, series in sorted(values.items()) if series}
        covered = len(set(metrics[key]) & set(regions))
        if covered < MIN_REGIONS:
            raise ValueError(f"{key}: only {covered} regions have data")
    today = date.today().isoformat()
    sources = {key: f"OECD ({today[:4]}), Regions, Cities and Local Areas database, table {spec[0]} (downloaded {today})"
               for key, spec in INDICATORS.items()}
    sources["oe_ghg"] += "; total emissions estimated from EDGAR (JRC), divided by population"
    factors = {name: {country: pack({y: rounded_to(v, 6) for y, v in years.items()}) for country, years in sorted(table.items())
                      if country in per_country}
               for name, table in conversions.items()}
    out = {"meta": {"built": today, "sources": sources}, "regions": regions, "conversions": factors, "metrics": metrics}
    path = DATA / "world_regions.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.name} ({path.stat().st_size / 1e6:.2f} MB): {len(regions)} regions in {len(per_country)} countries")


if __name__ == "__main__":
    main()
