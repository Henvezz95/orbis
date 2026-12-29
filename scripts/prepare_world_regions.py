"""Download regional statistics from the OECD: data/world_regions.json and a file per indicator in data/world_regions/.

Usage: python scripts/prepare_world_regions.py [indicator ...]     (all of data/oecd_indicators.json without any)

Covers the OECD's large regions (states, provinces, groups of prefectures, ...) of member and
partner countries, plus the national totals from the same tables. Empty cells stay missing.
Projections, "not regionalised" remainders and values known to be wrong are left out.
"""
import csv
import io
import json
import statistics
import sys
import time
from collections import Counter, defaultdict
from datetime import date

from common import DATA, YEAR_MAX, DownloadError, fetch
from region_data import (ENDS_EARLY, FORECAST, LATEST_FROM, OECD, Attempts, flag_list, load_list, load_series, pack,
                         remove_unlisted, removed_list, report_jumps, rounded_to, unpack, with_corrections, without_errors, write_indicator,
                         years_text)

# The latest version of a table; the two empty places are the reference area and the type of territory.
# Some tables answer only in the version before the latest one
API = "https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,{table}/A.TL2+CTRY...{selection}"
QUERY = "?dimensionAtObservation=AllDimensions&format=csvfilewithlabels&startPeriod={start}"
START = 1995  # earlier years cover few countries, with other borders and definitions, unless an indicator has its own "start"
PAUSE = 3     # seconds; the OECD limits the number of requests per hour

# GDP at constant prices and at purchasing power parity: the OECD uses one deflator and one PPP per
# country and year, so the nominal figures and these factors give the same values in a third of the space
CONVERSIONS = [
    {"key": "real", "table": "DSD_REG_ECO@DF_GDP", "select": "GDP._T.Q.USD_PPP_PS"},
    {"key": "ppp", "table": "DSD_REG_ECO@DF_GDP", "select": "GDP._T.V.USD_PPP_PS"}
]
MIN_REGIONS = 300   # fewer means that something changed at the source
# The OECD's marks for single figures, in Eurostat's letters
MARKS = {"B": "b", "D": "d", "U": "u", "E": "e", "I": "e", "P": "p", "F": FORECAST}

EXTRA = {"CY00": ("Cyprus", "CYP"), "MK00": ("North Macedonia", "MKD")}  # single regions without population data
LEFT_OUT = {"NO0B"}  # Svalbard and Jan Mayen: no statistics besides population


def selections_of(entry: dict) -> list:
    """Everything an indicator needs from its table: what is added up, and what it is divided by."""
    own = [entry["select"]] if isinstance(entry["select"], str) else entry["select"]
    return own + ([entry["per"]["select"]] if isinstance(entry.get("per"), dict) else [])


def download_table(table: str, selections: list, start: int) -> tuple[dict, dict]:
    """{selection: ({place: {year: value}}, {place: {year: flags}})} and {region code: (name, country)}.

    One request for all indicators of a table, because the OECD allows few of them.
    """
    parts = [selection.split(".") for selection in selections]
    together = ".".join("" if "" in names else "+".join(sorted(set(names))) for names in zip(*parts))
    request = lambda name: fetch(API.format(table=name, selection=together) + QUERY.format(start=start), lambda body: b"OBS_VALUE" in body[:3000], attempts=2)
    name, _, older = table.partition(",")
    try:
        text = request(name)
    except DownloadError:
        if not older:
            raise
        text = request(table)
    rows = csv.reader(io.StringIO(text.decode("utf-8-sig")))
    header = next(rows)
    column = {title: i for i, title in enumerate(header)}
    dimensions = [i for i in range(column["TERRITORIAL_TYPE"] + 2, column["TIME_PERIOD"], 2)]
    if any(len(names) != len(dimensions) for names in parts):
        raise ValueError(f"{table}: {len(dimensions)} dimensions, {[header[i] for i in dimensions]}")

    found = {selection: (defaultdict(dict), defaultdict(dict)) for selection in selections}
    places = {}
    for row in rows:
        code, year, value, mark = row[column["REF_AREA"]], int(row[column["TIME_PERIOD"]]), row[column["OBS_VALUE"]], MARKS.get(row[column["OBS_STATUS"]], "")
        if row[column["TERRITORIAL_LEVEL"]] == "TL2":
            if code.endswith("ZZ") or code in LEFT_OUT:
                continue
            places[code] = (row[column["Reference area"]], row[column["COUNTRY"]])
        if value in ("", "NaN") or not start <= year <= YEAR_MAX or mark == FORECAST:
            continue
        for selection, names in zip(selections, parts):
            if any(name and row[i] != name for name, i in zip(names, dimensions)):
                continue
            values, flags = found[selection]
            if year in values[code]:
                raise ValueError(f"{table} {selection}: two values for {code} in {year}; the selection is not specific enough")
            # Rates carry a multiplier too, already applied
            is_count = row[column["UNIT_MEASURE"]] in COUNTED
            values[code][year] = float(value) * (10 ** int(row[column["UNIT_MULT"]] or 0) if is_count else 1)
            if mark:
                flags[code][year] = mark
    return found, places


COUNTED = {"PS", "USD", "GWH", "T", "T_CO2E", "NGHT", "XDC"}  # units whose figures can be in thousands or millions


def read_indicator(entry: dict, found: dict, population: dict) -> tuple[dict, dict]:
    *own, last = [found[selection] for selection in selections_of(entry)]
    per = population if entry.get("per") == "population" else last[0] if "per" in entry else None
    if per is None or entry.get("per") == "population":
        own.append(last)
        used = own
    else:
        used = [*own, last]
    values = {}
    for place, series in own[0][0].items():
        for year in series:
            parts = [part[0].get(place, {}).get(year) for part in own]
            divisor = 1 if per is None else per.get(place, {}).get(year)
            if None not in parts and divisor:
                values.setdefault(place, {})[year] = sum(parts) / divisor * entry.get("times", 1)
    flags = defaultdict(lambda: defaultdict(str))
    for _, marks in used:
        for place, years in marks.items():
            for year, mark in years.items():
                flags[place][year] += mark
    return values, flags


def without_odd_totals(entry: dict, values: dict, country_of: dict, population: dict) -> dict:
    """National figures that contradict the average of their own regions: {country: years}."""
    members = defaultdict(list)
    for code in values:
        if code in country_of:
            members[country_of[code]].append(code)
    removed = {}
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
            if abs(average / total - 1) > entry["national"]:
                odd.append(year)
        if odd:
            removed[country] = list(values[country]) if len(odd) > compared / 2 else odd
    return removed


def shares_to_percent(values: dict, country_of: dict) -> dict:
    """National figures that are shares of one, while those of the regions are percentages."""
    ratios = []
    for country in set(country_of.values()) & set(values):
        for year, total in values[country].items():
            regions = [values[code][year] for code, c in country_of.items() if c == country and year in values.get(code, {})]
            if total and regions:
                ratios.append(sum(regions) / len(regions) / total)
    if not 30 < statistics.median(ratios) < 300:
        print("    national figures are percentages now: remove national_in_shares")
        return values
    return {place: series if place in country_of else {year: value * 100 for year, value in series.items()} for place, series in values.items()}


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


def name_regions(places: dict) -> dict:
    """{code: {"name", "country", "alias"}}, with the same names as in the European list."""
    names = json.loads((DATA / "world_region_names.json").read_text(encoding="utf-8"))
    europe = json.loads((DATA / "regions.json").read_text(encoding="utf-8"))["regions"]
    regions = {code: {"name": label, "country": country} for code, (label, country) in sorted(places.items())}
    regions.update({code: {"name": name, "country": country} for code, (name, country) in EXTRA.items()})
    for code, region in regions.items():
        known = europe.get(code)
        if known and known["country"] == region["country"]:
            words = {known["name"], known.get("alias", ""), region["name"]} - {known["name"], ""}
            region.update(name=known["name"], alias=" ".join(sorted(words)))
        region.update(names.get(code, {}))
        if not region.get("alias"):
            region.pop("alias", None)
    unknown = set(names) - set(regions)
    if unknown:
        raise ValueError(f"world_region_names.json has unknown codes: {sorted(unknown)}")
    return regions


def prepare(entry: dict, values: dict, flags: dict, country_of: dict, kept: set, population: dict) -> dict:
    """The content of the indicator's file."""
    key = entry["key"]
    outdated = {place: years_text(series) for place, series in values.items() if place in kept and series and max(series) < LATEST_FROM}
    values = {place: {year: value for year, value in series.items() if year >= entry.get("start", START)}
              for place, series in values.items() if place in kept and place not in outdated}
    if entry.get("national_in_shares"):
        values = shares_to_percent(values, country_of)
    values, corrected = with_corrections(entry.get("correct", []), values, country_of)
    values, removed = without_errors(entry, values, country_of)
    if "regions_only" in entry:
        for country in set(country_of.values()) & set(values):
            removed[entry["regions_only"]][country] = years_text(values.pop(country))
    if "national" in entry:
        for country, years in without_odd_totals(entry, values, country_of, population).items():
            print(f"    {key}: national figure of {country} left out for {len(years)} years")
            values[country] = {year: value for year, value in values[country].items() if year not in years}
            removed["The national figure does not match the average of the country’s regions"][country] = years_text(years)
    is_region = lambda place: place in country_of
    values = {place: series for place, series in values.items() if series}
    covered = sum(map(is_region, values))
    if covered < entry.get("min_regions", MIN_REGIONS):
        raise ValueError(f"{key}: only {covered} regions have data")
    last = max(max(series) for series in values.values())
    print(f"{key}: {covered} regions, {min(min(series) for series in values.values())}–{last}{f', {len(outdated)} outdated series left out' if outdated else ''}")
    report_jumps(key, {p: s for p, s in values.items() if is_region(p)}, entry.get("jump", 0.6))
    scale = entry.get("stored_in", 1)
    return {
        "series": {place: pack({year: rounded_to(value / scale, entry.get("digits", 4), entry.get("decimals")) for year, value in series.items()}) for place, series in sorted(values.items())},
        "flags": flag_list(flags, values, country_of),
        "removed": removed_list(removed, values, country_of),
        "not_shown": removed_list({ENDS_EARLY: outdated}, values, country_of),
        **({"corrected": corrected} if corrected else {})
    }


def main() -> None:
    wanted = set(sys.argv[1:])
    indicators = load_list(OECD)
    path = DATA / "world_regions.json"
    entries = [entry for entry in indicators if not wanted or entry["key"] in wanted]
    tables, starts = defaultdict(list), {}
    for entry in entries + ([] if wanted else CONVERSIONS):
        table = entry["table"]
        tables[table] += [s for s in selections_of(entry) if s not in tables[table]]
        starts[table] = min(starts.get(table, 9999), entry.get("start", START))

    found, places = {}, {}
    for table, selections in tables.items():
        try:
            found[table], here = download_table(table, selections, starts[table])
        except DownloadError as err:
            print(f"{table}: {err}")
            continue
        if "DF_DENSITY" in table:  # the other tables add outdated regions and parts of regions
            places = here
        time.sleep(PAUSE)
    if wanted:
        regions = json.loads(path.read_text(encoding="utf-8"))["regions"]
        population = {place: {year: value * 1e3 for year, value in unpack(series).items()} for place, series in load_series(OECD, "oe_population").items()}
    else:
        regions = name_regions(places)
    country_of = {code: region["country"] for code, region in regions.items()}
    per_country = Counter(country_of.values())
    # A country that is a single region needs no separate national total
    kept = set(regions) | {country for country, n in per_country.items() if n > 1}

    if not wanted:
        entry = next(entry for entry in entries if entry["key"] == "oe_population")
        population, _ = without_errors(entry, read_indicator(entry, found[entry["table"]], {})[0], country_of)
        gdp = next(entry for entry in entries if entry["key"] == "oe_gdppc")
        nominal = found[gdp["table"]][gdp["select"]][0]
        factors = {}
        for conversion in CONVERSIONS:
            converted = found[conversion["table"]][conversion["select"]][0]
            table = conversion_factors(nominal, converted, country_of)
            table, corrected = with_corrections(gdp.get("correct_conversions", []), table, {})
            factors[conversion["key"]] = {country: pack({year: rounded_to(value, 6) for year, value in years.items()})
                                          for country, years in sorted(table.items()) if country in per_country}
    today, attempts = date.today().isoformat(), Attempts()

    def refresh(entry: dict) -> None:
        if entry["table"] not in found:
            raise ValueError("its table could not be downloaded")
        values, flags = read_indicator(entry, found[entry["table"]], population)
        write_indicator(OECD, entry["key"], {"updated": today, **prepare(entry, values, flags, country_of, kept, population)})

    for entry in entries:
        attempts.run(entry["key"], lambda: refresh(entry))
    attempts.finish()
    remove_unlisted(OECD)
    if not wanted:
        out = {"built": today, "regions": regions, "conversions": factors, "corrected": corrected}
        path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{len(regions)} regions in {len(per_country)} countries")


if __name__ == "__main__":
    main()
