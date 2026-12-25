"""Median age of the groups of countries, from the UN's population by single year of age.

A median cannot be averaged, so the ages of all members are put together first. Run by hand after a
new edition of the UN's World Population Prospects or a change in data/groups.json; rewrites
data/group_ages.json. Download (about 60 MB): see UN_AGES_URL.
"""
import csv
import gzip
import json
from collections import defaultdict

from common import DATA, RAW, YEAR_MIN, fetch
from groups import load_groups
from un_projections import LAST_ESTIMATE, UN_EDITION, UN_URL

UN_AGES_FILE = f"WPP{UN_EDITION}_PopulationBySingleAgeSex_Medium_1950-{LAST_ESTIMATE}.csv.gz"
UN_AGES_URL = f"{UN_URL.rsplit('/', 1)[0]}/{UN_AGES_FILE}"


def median_age(by_age: list) -> float:
    """As the UN gives it: its medians are exactly one year below those of its own population by age."""
    half = sum(by_age) / 2
    for age, people in enumerate(by_age):
        if people >= half:
            return age - 1 + half / people
        half -= people
    raise ValueError("no people")


def main() -> None:
    path = RAW / UN_AGES_FILE
    if not path.exists():
        path.write_bytes(fetch(UN_AGES_URL, lambda body: body.startswith(b"\x1f\x8b")))
    names = json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["names"]
    groups = load_groups(names)
    members = {g["id"]: set(g["members"].split()) for g in groups}
    totals = {group: defaultdict(lambda: [0.0] * 101) for group in members}  # group -> year -> people by age
    found = defaultdict(set)
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            place, year = row["ISO3_code"], int(row["Time"])
            if not place or year < YEAR_MIN:
                continue
            for group, countries in members.items():
                if place in countries:
                    totals[group][year][int(row["AgeGrpStart"])] += float(row["PopTotal"])
                    found[group].add(place)
    missing = {group: sorted(countries - found[group]) for group, countries in members.items() if countries - found[group]}
    out = {group: [YEAR_MIN] + [round(median_age(years[y]), 1) for y in range(YEAR_MIN, LAST_ESTIMATE + 1)]
           for group, years in totals.items() if group not in missing}
    (DATA / "group_ages.json").write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(out)} groups up to {LAST_ESTIMATE}; left out, with the members the UN does not list: {missing}")


if __name__ == "__main__":
    main()
