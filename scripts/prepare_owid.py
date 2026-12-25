"""Check the charts in data/owid_charts.json and write data/owid_catalogue.json.

The app downloads a chart's values when the user picks it; this script decides which
charts are safe to offer and records the exact column, unit, years and coverage.
A chart is left out, with a warning, if it cannot be reused, has no usable numbers,
contradicts itself, covers too few countries or is out of date.
"""
import concurrent.futures
import csv
import io
import json
import re
from collections import Counter

from common import DATA, OWID, OWID_CODE_FIX, OWID_QUERY, YEAR_MAX, YEAR_MIN, DownloadError, clean_citation, fetch

NUMBER = re.compile(r"^-?\d+(\.\d+)?([eE][-+]?\d+)?$")
MIN_COUNTRIES = 40
MIN_COUNTRIES_EXCEPTIONS = {"nuclear-warhead-stockpiles": 9}
MAX_AGE = 9  # years since the newest value
MAX_SKIPPED = 0.1  # share of charts that may fail before the whole run does
POPULATION_PROJECTED = re.compile(r"Population estimates from (\d{4}) onwards are projections")
# From data/owid_charts.json, as they are:
#   id         name in links, if the slug is taken (a page can have several views)
#   view       which view of the page, as in its address
#   limits     [lowest, highest] possible value; others are errors of the source and are left out
#   leave_out  {place: {"years": [...], "why": "..."}}, other errors
#   until      last recorded year; later values are projections
#   missing    what a year without a row means: "same" (a running total) or "zero" (events)
#   combine    for groups without a figure in the chart: as in data/group_rules.json, or not at all
#   footnote   false if the source's note under the chart does not help; it is shown with the definition
#   notes      keys of "about" in data/notes.json, shown behind the "i"
COPIED = ("id", "view", "words", "publisher", "popular", "limits", "leave_out", "until", "missing", "combine", "notes", "footnote")


class Unusable(Exception):
    pass


class NoUnit(Unusable):
    pass


def read_columns(text: str, names: set) -> dict:
    """{column: {(iso3, year): value}} for countries and complete years only.

    Blank or non-numeric cells are missing values, never zeros.
    """
    reader = csv.reader(io.StringIO(text))
    header = next(reader)
    if [h.lower() for h in header[:3]] != ["entity", "code", "year"]:
        raise Unusable(f"unexpected columns {header[:3]}")
    columns = {name: {} for name in header[3:]}
    for row in reader:
        iso3 = OWID_CODE_FIX.get(row[1], row[1])
        if iso3 not in names or not row[2].isdigit() or not YEAR_MIN <= int(row[2]) <= YEAR_MAX:
            continue
        key = (iso3, int(row[2]))
        for name, cell in zip(header[3:], row[3:]):
            if not NUMBER.match(cell.strip()):
                continue
            value = float(cell)
            if columns[name].setdefault(key, value) != value:
                raise Unusable(f"two different values for {key}")
    return {name: values for name, values in columns.items() if values}


def download_chart(chart: dict, download=fetch) -> tuple:
    view = f"&{chart['view']}" if "view" in chart else ""
    try:
        return (download(f"{OWID}/{chart['slug']}.csv{OWID_QUERY}{view}"),
                json.loads(download(f"{OWID}/{chart['slug']}.metadata.json{OWID_QUERY}{view}")))
    except DownloadError as err:
        raise Unusable(str(err))


def without_errors(values: dict, chart: dict) -> dict:
    """Leave out what data/owid_charts.json says; the app does the same (removeErrors in 23_catalogue.js)."""
    low, high = chart.get("limits", (float("-inf"), float("inf")))
    left_out = {(place, year) for place, item in chart.get("leave_out", {}).items() for year in item["years"]}
    return {(place, year): value for (place, year), value in values.items()
            if low <= value <= high and year <= chart.get("until", YEAR_MAX) and (place, year) not in left_out}


def check_chart(chart: dict, names: set, download=fetch) -> tuple:
    """(entry of the catalogue, {(iso3, year): value})"""
    body, meta = download_chart(chart, download)
    columns = read_columns(body.decode("utf-8"), names)
    if len(columns) != 1:
        raise Unusable(f"expected one numeric column, found {sorted(columns)}")
    (column, values), = columns.items()
    values = without_errors(values, chart)

    countries = {iso3 for iso3, _ in values if iso3 != "WLD"}
    years = [year for iso3, year in values if iso3 != "WLD"]
    if len(countries) < MIN_COUNTRIES_EXCEPTIONS.get(chart["slug"], MIN_COUNTRIES):
        raise Unusable(f"only {len(countries)} countries")
    if max(years) < YEAR_MAX - chart.get("max_age", MAX_AGE):
        raise Unusable(f"newest value is from {max(years)}")

    info = meta["columns"].get(column)
    if not info:
        raise Unusable("a column without a description")
    unit = chart.get("unit") or info.get("unit")
    if not unit:
        raise NoUnit('no unit; add one in owid_charts.json')
    short = (info.get("shortUnit") or "").strip()
    projected = POPULATION_PROJECTED.search(info.get("descriptionProcessing") or "")
    return {
        "slug": chart["slug"],
        "column": column,
        "name": chart.get("name") or meta["chart"].get("title") or info.get("titleShort") or chart["slug"],
        "unit": unit,
        "format": chart.get("format") or ("percent" if short == "%" or unit.startswith("%") else "dollar" if short == "$" else "number"),
        "topic": chart["topic"],
        **{key: chart[key] for key in COPIED if key in chart},
        "years": [min(years), max(years)],
        "countries": len(countries),
        "size": len(body),  # for the progress bar
        "source": clean_citation(info["citationShort"]),
        # Values per person are recorded, but divided by a projected number of people
        **({"people_projected_from": int(projected[1])} if projected and int(projected[1]) <= max(years) else {}),
    }, values


def main() -> None:
    charts = json.loads((DATA / "owid_charts.json").read_text(encoding="utf-8"))
    names = set(json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"])

    def attempt(chart):
        try:
            return check_chart(chart, names)[0]
        except Unusable as err:
            return str(err)

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        results = list(pool.map(attempt, charts))
    skipped = [(c.get("id", c["slug"]), r) for c, r in zip(charts, results) if isinstance(r, str)]
    for slug, reason in skipped:
        print(f"::warning::OWID chart left out: {slug}: {reason}")
    if len(skipped) > MAX_SKIPPED * len(charts):
        raise SystemExit(f"{len(skipped)} of {len(charts)} charts failed; catalogue not updated")

    entries = [r for r in results if not isinstance(r, str)]
    lines = ",\n  ".join(json.dumps(entry, ensure_ascii=False) for entry in entries)
    (DATA / "owid_catalogue.json").write_text(f"[\n  {lines}\n]\n", encoding="utf-8")
    print(f"{len(entries)} charts, by topic: {dict(Counter(e['topic'] for e in entries))}")


if __name__ == "__main__":
    main()
