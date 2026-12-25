"""Collect the World Bank's remarks about how single countries' figures were made: data/world_bank_notes.json.

Run by hand, like prepare_group_rules.py, when the World Bank publishes a new edition. The app shows them
behind the "i" under a chart, with the notes in data/notes.json, which are written by hand. Collected here:
    exchange: places with several exchange rates, where dollars are converted at the World Bank's own rate
    ppp:      places without a survey of prices, whose PPP rate is estimated
    joined:   populations that come from the UN before this year, from the place's own statistics afterwards
    breaks:   years when the way of counting the population changed
"""
import csv
import io
import json
import re
import zipfile
from collections import defaultdict

from common import DATA, RAW, fetch
from prepare_group_rules import BULK_URL

UN_BEFORE = "Data up to the year before this year are from UN World Population Prospects"


def rows(archive: zipfile.ZipFile, name: str) -> list:
    with archive.open(next(f for f in archive.namelist() if f.lower().endswith(name))) as f:
        return list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")))


def main() -> None:
    path = RAW / "WDI_CSV.zip"
    if not path.exists():
        path.write_bytes(fetch(BULK_URL, lambda body: body.startswith(b"PK")))
    places = set(json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"])
    with zipfile.ZipFile(path) as archive:
        countries = rows(archive, "wdicountry.csv")
        by_series = rows(archive, "wdicountry-series.csv")
        footnotes = rows(archive, "wdifootnote.csv")

    exchange = {}
    for row in countries:
        note = row["Special Notes"]
        if row["Country Code"] in places and "multiple or dual exchange rate activity exists" in note:
            years = re.search(r"this applies to (?:the period )?(\d{4})-(\d{4})", note)
            exchange[row["Country Code"]] = f"{years[1]}–{years[2]}" if years else ""

    ppp = sorted(row["CountryCode"] for row in by_series
                 if row["SeriesCode"] == "NY.GDP.PCAP.PP.CD" and "based on regression" in row["DESCRIPTION"])

    joined, breaks = {}, defaultdict(set)
    for row in footnotes:
        if row["SeriesCode"] != "SP.POP.TOTL" or not row["DESCRIPTION"].startswith("Break in series"):
            continue
        place, year = row["CountryCode"], int(row["Year"].strip()[2:])
        if UN_BEFORE in row["DESCRIPTION"]:
            joined[place] = year
        else:
            breaks[place].add(year)

    out = {"exchange": exchange, "ppp": " ".join(ppp), "joined": joined,
           "breaks": {place: ", ".join(map(str, sorted(years))) for place, years in sorted(breaks.items())}}
    (DATA / "world_bank_notes.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print({name: len(value.split() if isinstance(value, str) else value) for name, value in out.items()})


if __name__ == "__main__":
    main()
