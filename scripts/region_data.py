"""Shared by the scripts for regional data: the lists of indicators, their checks and their files.

data/eurostat_indicators.json and data/oecd_indicators.json are written by hand, one line per indicator:
  key, table, select   where the figures are: the table, and the selection of its other dimensions
                       (a list of selections is added up)
  minus                another selection that is subtracted (Eurostat only)
  per                  divided by another selection ({"table", "select"}, or "population" for a place's people)
  times                multiplied by this number
  limits               [lowest, highest] possible value; others are errors of the source and are left out
  leave_out            [{"places": "IN30 COL*", "from": 2014, "to": 2016, "why": "..."}], other errors;
                       "COL*" is a country with all its regions, "COL+" only its regions. Shown behind the "i"
  correct              [{"places": "BGR*", "times": 2, "while": ["BGR", 2022, 35000], "why": "..."}], errors with a
                       known cause: multiplied by this number, as long as the figure of that place and year is
                       below the last number, which means that the source still has the error. Also behind the "i"
  correct_conversions  the same for the factors that turn nominal GDP into real and PPP figures (OECD only)
  digits, decimals     how the figures are rounded: significant digits, and at most this many decimals
  start                first year, if it is not that of the script (OECD only)
  about, notes         what the indicator measures (a text, or a list of paragraphs) and what to know about it,
                       shown behind the "i"
  national             how far a national figure may be from the average of its regions (OECD only)
  regions_only         why the national figures of the table are not used (OECD only)
  national_in_shares   the source has percentages for regions and shares of one for countries (OECD only)
  credit               added to the source: who made the figures that the publisher uses
  name, theme, group, unit, words, ...   how the app lists it, and which indicator of the countries ("world")
                       or of the other list ("oecd") is the same
  format, colors, scale, good   how it is drawn, if the values do not tell (src/js/24_indicators.js). The main indicators have these in
                       src/js/30_region_metrics.js instead, with colours chosen by hand
"""
import json
from collections import Counter, defaultdict

from common import DATA, DownloadError

EUROSTAT, OECD = "eurostat_indicators.json", "oecd_indicators.json"
FOLDERS = {EUROSTAT: DATA / "regions", OECD: DATA / "world_regions"}
MAX_IMPLAUSIBLE = 0.01
MAX_FAILED = 0.1  # share of the indicators that a refresh may leave as they were
LATEST_FROM = 2010  # series that end earlier are too old to compare with the others
MIN_FIRST_YEAR_COVERAGE = 0.4  # start a series once this share of its regions reports
# Not errors, so the "i" stays grey for them
FEW_REGIONS = "Fewer than four in ten regions have figures for these years"
ENDS_EARLY = f"There is nothing after {LATEST_FROM - 1} to compare with other places"

# What the publishers say about single figures: Eurostat's letters, and the OECD's when they mean the same
FLAGS = "bduep"  # break in the series, definition differs, unreliable, estimated, provisional
FORECAST = "f"


def load_list(name: str) -> list:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def load_series(name: str, key: str) -> dict:
    return json.loads((FOLDERS[name] / f"{key}.json").read_text(encoding="utf-8"))["series"]


def pack(values: dict) -> list:
    first, last = min(values), max(values)
    return [first] + [values.get(year) for year in range(first, last + 1)]


def unpack(series: list) -> dict:
    first, *values = series
    return {first + i: value for i, value in enumerate(values) if value is not None}


def rounded_to(value: float, digits: int | None, decimals: int | None = None) -> float:
    """Significant digits; whole numbers above that size. Not more decimals than this, if it is given."""
    rounded = float(f"{value:.{digits}g}") if digits else value
    rounded = round(rounded, decimals) if decimals is not None else rounded
    return int(rounded) if rounded == int(rounded) else rounded


def years_text(years) -> str:
    """[2012, 2013, 2014, 2016] -> "2012–2014, 2016" """
    ranges = []
    for year in sorted(years):
        if ranges and year == ranges[-1][1] + 1:
            ranges[-1][1] = year
        else:
            ranges.append([year, year])
    return ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in ranges)


def by_country(facts: dict, places, country_of: dict) -> list:
    """[[years, "ITA* DE21 ..."], ...] from {place: years}: a country stands for all its places if they agree."""
    members = defaultdict(set)
    for place in places:
        members[country_of.get(place, place)].add(place)
    found = defaultdict(list)
    for country, own in sorted(members.items()):
        texts = {facts.get(place) for place in own}
        if len(texts) == 1 and None not in texts and len(own) > 1:
            found[texts.pop()].append(f"{country}*")
            continue
        for place in sorted(own):
            if place in facts:
                found[facts[place]].append(place)
    return [[years, " ".join(where)] for years, where in sorted(found.items())]


def names_of(place: str, country_of: dict) -> set:
    """How a rule can name a place: "ITC4", "ITA*" (the country and its regions) or "ITA+" (only its regions)."""
    return {place, f"{country_of.get(place, place)}*", *([f"{country_of[place]}+"] if place in country_of else [])}


def with_corrections(rules: list, values: dict, country_of: dict) -> tuple[dict, list]:
    """The values with the corrections of these rules, and [[years, why, places]] for the "i"."""
    values, notes = dict(values), []
    for rule in rules:
        witness, year, below = rule["while"]
        if year not in values.get(witness, {}):
            raise ValueError(f"no figure of {witness} in {year}, which tells if the source still has an error")
        if values[witness][year] >= below:
            print(f"    {rule['places']}: the source has corrected its error, so remove the rule from the list")
            continue
        wrong = [place for place in values if names_of(place, country_of) & set(rule["places"].split())]
        notes.append([years_text({year for place in wrong for year in values[place]}), rule["why"], rule["places"]])
        for place in wrong:
            values[place] = {year: value * rule["times"] for year, value in values[place].items()}
    return values, notes


def without_errors(entry: dict, values: dict, country_of: dict) -> tuple[dict, dict]:
    """The values that are kept, and why others are not: {reason: {place: "2014, 2016–2018"}}."""
    low, high = entry["limits"]
    rules = [(set(rule["places"].split()), rule.get("from", 0), rule.get("to", 9999), rule["why"]) for rule in entry.get("leave_out", [])]
    kept, removed, implausible, total = {}, defaultdict(dict), 0, 0
    for place, series in values.items():
        names = names_of(place, country_of)
        total += len(series)
        reasons, kept[place] = defaultdict(list), {}
        for year, value in series.items():
            rule = next((why for places, first, last, why in rules if names & places and first <= year <= last), None)
            if rule:
                reasons[rule].append(year)
            elif not low <= value <= high:
                implausible += 1
                reasons["not plausible"].append((year, value))
            else:
                kept[place][year] = value
        for why, years in reasons.items():
            if why == "not plausible":
                worst = sorted({f"{value:.4g}" for _, value in years}, key=float)
                why = f"The source has {worst[0] if len(worst) == 1 else f'values from {worst[0]} to {worst[-1]}'}, which is not plausible"
                years = [year for year, _ in years]
            removed[why][place] = years_text(years)
    if implausible > MAX_IMPLAUSIBLE * total:
        raise ValueError(f"{entry['key']}: too many implausible values ({implausible} of {total})")
    return {place: series for place, series in kept.items() if series}, removed


def from_first_good_year(values: dict, is_region) -> tuple[dict, dict]:
    """The values without the first years, when few regions report, and {place: "2001–2003"}: what that leaves out."""
    regions = [series for place, series in values.items() if is_region(place)]
    coverage = Counter(year for series in regions for year in series)
    start = min(year for year, n in coverage.items() if n >= MIN_FIRST_YEAR_COVERAGE * len(regions))
    kept = {place: {year: value for year, value in series.items() if year >= start} for place, series in values.items()}
    early = {place: years_text(years) for place, series in values.items() if (years := [year for year in series if year < start])}
    return {place: series for place, series in kept.items() if series}, early


def removed_list(removed: dict, values: dict, country_of: dict) -> list:
    """["2014, 2016–2018", why, "COL* IN30"]: what was left out, for the "i"."""
    return [[years, why, places] for why, facts in removed.items() for years, places in by_country(facts, {*values, *facts}, country_of)]


def flag_list(flags: dict, values: dict, country_of: dict) -> list:
    """[letter, "2014, 2021", "ITA* DE21"]: which years the source marks, and where."""
    found = []
    for letter in FLAGS:
        marked = {}
        for place, series in values.items():
            # The first year of a series cannot be a break
            years = [year for year in series if letter in flags.get(place, {}).get(year, "") and not (letter == "b" and year == min(series))]
            if years:
                marked[place] = years_text(years)
        found += [[letter, *line] for line in by_country(marked, values, country_of)]
    return found


def write_indicator(name: str, key: str, content: dict) -> None:
    """Without a new date if nothing else is new, so visitors keep the copy they have."""
    FOLDERS[name].mkdir(exist_ok=True)
    path = FOLDERS[name] / f"{key}.json"
    content = {field: value for field, value in content.items() if value}
    if path.exists():
        old = json.loads(path.read_text(encoding="utf-8"))
        if {**old, "updated": ""} == {**json.loads(json.dumps(content)), "updated": ""}:
            return
    path.write_text(json.dumps(content, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


class Attempts:
    """Runs a step for every indicator. One that fails keeps its previous file; too many stop the refresh."""

    def __init__(self) -> None:
        self.total, self.failed = 0, []

    def run(self, key: str, step) -> None:
        self.total += 1
        try:
            step()
        except (DownloadError, ValueError) as err:
            self.failed.append(key)
            print(f"::warning::{key} was not updated: {err}")

    def finish(self) -> None:
        if len(self.failed) > MAX_FAILED * self.total:
            raise SystemExit(f"{len(self.failed)} of {self.total} indicators failed: {', '.join(self.failed)}")


def remove_unlisted(name: str) -> None:
    listed = {entry["key"] for entry in load_list(name)}
    for path in FOLDERS[name].glob("*.json"):
        if path.stem not in listed:
            path.unlink()


def report_jumps(key: str, values: dict, limit: float = 0.6, shown: int = 6) -> None:
    """Print sudden changes, to be checked by hand and listed in "leave_out" when wrong."""
    found = []
    for code, series in values.items():
        years = sorted(series)
        found += [(abs(series[b] / series[a] - 1), code, b, series[a], series[b])
                  for a, b in zip(years, years[1:]) if series[a] and b - a <= 2 and abs(series[b] / series[a] - 1) > limit]
    for change, code, year, before, after in sorted(found, reverse=True)[:shown]:
        print(f"    {code} {year}: {before:.4g} -> {after:.4g} ({change:+.0%})")
