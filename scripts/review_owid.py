"""Look for charts of Our World in Data that the app could add, and write data/owid_review.csv.

Charts are often an indicator that is already here under another name. Names do not tell, so
the values are compared: with every World Bank, IMF and built-in indicator and with each other.
The column "found" is the result; "decision" is written by hand and kept when this runs again.

    pip install numpy
    python scripts/prepare_group_rules.py   # downloads raw/WDI_CSV.zip, if it is not there
    python scripts/review_owid.py           # about 10 minutes the first time, then from raw/owid/
"""
import concurrent.futures
import csv
import io
import json
import re
import zipfile
from collections import Counter

import numpy as np

import prepare_owid
from common import DATA, OWID, OWID_QUERY, RAW, YEAR_MAX, YEAR_MIN, DownloadError, fetch

CACHE = RAW / "owid"
YEARS = YEAR_MAX - YEAR_MIN + 1
MIN_SHARED = 60        # values that two indicators must have in common
MIN_SHARED_PLACES = 20
COLUMNS = ["slug", "name", "unit", "countries", "first_year", "last_year", "found", "like", "decision"]


def load(name: str):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


# ---- Downloads, kept in raw/owid/; an empty file means that the chart may not be downloaded ----
def cached(url: str) -> bytes:
    name, _, view = url.rsplit("/", 1)[1].replace(OWID_QUERY, "").partition("&")
    path = CACHE / (f"{view.replace('&', '_')}.{name}" if view else name)
    if not path.exists():
        try:
            path.write_bytes(fetch(url))
        except DownloadError:
            path.write_bytes(b"")
    body = path.read_bytes()
    if not body:
        raise DownloadError("not available")
    return body


def settings_of(slug: str) -> dict | None:
    try:
        return json.loads(cached(f"{OWID}/{slug}.config.json"))
    except DownloadError:
        return None


def key_of(chart: dict) -> str:
    return chart.get("id", chart["slug"])


def charts_to_check(known: set) -> tuple:
    """One chart for each dataset that is not in the app, the one with the shortest name; and
    pages with several views, of which the first is checked."""
    sitemap = fetch("https://ourworldindata.org/sitemap.xml").decode("utf-8")
    slugs = sorted(set(re.findall(r"/grapher/([^<?]+)", sitemap)) | known)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        settings = dict(zip(slugs, pool.map(settings_of, slugs)))
    charts_of = {}
    pages = {slug for slug, s in settings.items() if not s} - known
    for slug in settings.keys() - pages:
        s = settings[slug] or {}
        lines = [d["variableId"] for d in s.get("dimensions", []) if d["property"] == "y"]
        on_map = str((s.get("map") or {}).get("columnSlug", ""))
        if s.get("hasMapTab") and on_map.isdigit():
            charts_of.setdefault(int(on_map), []).append(slug)
        elif len(lines) == 1 or (lines and s.get("hasMapTab")):
            charts_of.setdefault(lines[0], []).append(slug)
    return sorted(min(slugs, key=lambda slug: ("-vs-" in slug, len(slug), slug))
                  for slugs in charts_of.values() if not known & set(slugs)), pages


# ---- Every indicator as one row: country after country, year after year ----
class Table:
    def __init__(self, places: list):
        self.start = {place: i * YEARS - YEAR_MIN for i, place in enumerate(places)}
        self.labels, self.rows = {}, {}

    def add(self, key: str, label: str, values: dict) -> None:
        row = np.full(len(self.start) * YEARS, np.nan)
        for (place, year), value in values.items():
            if place in self.start and YEAR_MIN <= year <= YEAR_MAX:
                row[self.start[place] + year] = value
        self.labels[key], self.rows[key] = label, row


def unpack(series: dict) -> dict:
    """{place: [first year, value, value...]} -> {(place, year): value}"""
    return {(place, first + i): value for place, (first, *values) in series.items()
            for i, value in enumerate(values) if value is not None}


def add_indicators_of_the_app(table: Table) -> None:
    indicators = load("indicators.json")
    names = {code: name for code, name, *_ in indicators["wdi"]["list"]}
    values = {}
    with zipfile.ZipFile(RAW / "WDI_CSV.zip") as bulk, bulk.open("WDICSV.csv") as file:
        rows = csv.reader(io.TextIOWrapper(file, "utf-8-sig"))
        header = next(rows)
        for row in rows:
            if row[3] in names:
                values.setdefault(row[3], {}).update(
                    {(row[1], int(year)): float(cell) for year, cell in zip(header[4:], row[4:]) if year.isdigit() and cell})
    for code, points in values.items():
        table.add(code, names[code], points)
    for key, series in {**indicators["metrics"], **load("imf.json")["metrics"]}.items():
        table.add(f"built-in:{key}", key, unpack(series))


# ---- Comparing ----
def rank_correlations(rows: np.ndarray) -> np.ndarray:
    known = ~np.isnan(rows)
    ranks = np.zeros_like(rows, dtype=np.float32)
    for row, rank, is_known in zip(rows, ranks, known):
        _, position, count = np.unique(row[is_known], return_inverse=True, return_counts=True)
        middle = np.cumsum(count) - (count - 1) / 2
        rank[is_known] = middle[position] / max(1, is_known.sum()) - 0.5
    known = known.astype(np.float32)
    shared = known @ known.T
    a, squares = ranks @ known.T, ranks ** 2 @ known.T
    with np.errstate(all="ignore"):
        result = (shared * (ranks @ ranks.T) - a * a.T) / np.sqrt((shared * squares - a ** 2) * (shared * squares.T - a.T ** 2))
    result[~np.isfinite(result) | (shared < MIN_SHARED)] = 0
    np.fill_diagonal(result, 0)
    return result


def scaled_difference(x: np.ndarray, y: np.ndarray) -> tuple:
    """How x differs from y after a change of unit: (share of values within 2%, median difference)."""
    usable = (np.abs(x) > 1e-12) & (np.abs(y) > 1e-12)
    if usable.sum() < 20:
        return 0, np.inf
    ratio = x[usable] / y[usable]
    middle = np.median(ratio)
    difference = np.abs(ratio / middle - 1) if middle else np.full(len(ratio), np.inf)
    return (difference < 0.02).mean(), np.median(difference)


def likeness(x: np.ndarray, y: np.ndarray, correlation: float, places: int) -> str:
    """Why x is y under another name, or an empty text; places: how many x has."""
    both = ~np.isnan(x) & ~np.isnan(y)
    if len(set(np.flatnonzero(both) // YEARS)) < min(MIN_SHARED_PLACES, 0.4 * places):
        return ""
    a, b = x[both], y[both]
    variants = [b, 100 - b] if correlation < 0 and b.min() >= 0 and b.max() <= 100.5 else [b]
    same, difference = max((scaled_difference(a, v) for v in variants), key=lambda d: (d[0], -d[1]))
    if same > 0.8:
        return "same numbers"
    if (abs(correlation) > 0.97 and difference < 0.10) or (abs(correlation) > 0.985 and difference < 0.13):
        return "nearly the same"
    if abs(correlation) > 0.95:  # a share of the world's total, for example
        yearly = [scaled_difference(x[i::YEARS][both[i::YEARS]], y[i::YEARS][both[i::YEARS]])[1] for i in range(YEARS)]
        if np.median([d for d in yearly if np.isfinite(d)] or [1]) < 0.01:
            return "same map every year"
    return ""


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    names = set(load("indicators.json")["names"])
    in_app = {key_of(chart): chart for chart in load("owid_charts.json")}
    review = DATA / "owid_review.csv"
    decisions = {}
    if review.exists():
        with review.open(encoding="utf-8", newline="") as file:
            decisions = {row["slug"]: row["decision"] for row in csv.DictReader(file)}

    charts, pages = charts_to_check({chart["slug"] for chart in in_app.values()})
    slugs = [*charts, *sorted(pages), *in_app]
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for slug in slugs:
            pool.submit(prepare_owid.download_chart, in_app.get(slug, {"slug": slug}), cached)
    table, entries, problems = Table(sorted(names)), {}, Counter()
    add_indicators_of_the_app(table)
    for slug in slugs:
        chart = in_app.get(slug, {"slug": slug, "topic": ""})
        try:
            try:
                entry, values = prepare_owid.check_chart(chart, names, cached)
            except prepare_owid.NoUnit:
                entry, values = prepare_owid.check_chart({**chart, "unit": "?"}, names, cached)
        except prepare_owid.Unusable as err:
            problems[re.sub(r"[\d\[(:].*", "", str(err)).strip()] += 1
            continue
        entries[slug] = entry
        table.add(slug, entry["name"], values)
    print(f"{len(slugs)} datasets, {len(entries)} usable; not usable: {dict(problems.most_common())}")

    keys = list(table.rows)
    correlations = rank_correlations(np.array(list(table.rows.values())))
    position = {key: i for i, key in enumerate(keys)}
    accepted = {key for key in keys if key not in entries or key in in_app}
    rows = []
    # The newest and longest one of several equal charts is kept; the first view of a page can change
    for slug in sorted(entries, key=lambda s: (s not in in_app, s in pages, -entries[s]["years"][1], -np.isfinite(table.rows[s]).sum())):
        entry, row, at = entries[slug], table.rows[slug], position[slug]
        found, like = "new", ""
        if slug in in_app:
            found = "in the app"
        elif len(np.unique(row[np.isfinite(row)])) <= 6:
            found = "yes/no or a few steps"
        else:
            years_per_place = np.isfinite(row).reshape(-1, YEARS).sum(axis=1)
            candidates = [keys[i] for i in np.argsort(-np.abs(correlations[at]))[:15] if keys[i] in accepted and abs(correlations[at, i]) > 0.9]
            reasons = {key: likeness(row, table.rows[key], correlations[at, position[key]], entry["countries"]) for key in candidates}
            best = next((key for why in ("same numbers", "nearly the same", "same map every year") for key in candidates if reasons[key] == why), None)
            if best:
                found, like = reasons[best], f"{table.labels[best]} ({best})"
            elif np.median(years_per_place[years_per_place > 0]) < 2:
                found = "one value per country"
            else:
                accepted.add(slug)
        rows.append([slug, entry["name"], entry["unit"], entry["countries"], *entry["years"], found, like, decisions.get(slug, "")])
    with review.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerows([COLUMNS, *sorted(rows, key=lambda r: (r[6], r[1], r[0]))])
    print(Counter(row[6] for row in rows))


if __name__ == "__main__":
    main()
