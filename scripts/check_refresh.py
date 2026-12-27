"""Compare refreshed indicators, groups and regions with the committed ones; fail if they look wrong.

Usage: python scripts/check_refresh.py folder_with_the_previous_files
Guards the automatic refresh against partial downloads and silent changes such as a
new base year, which would make the labels in the app wrong.
"""
import json
import statistics
import sys
from pathlib import Path

from common import DATA

FILES = ("indicators.json", "group_values.json")
FOLDERS = ("regions", "world_regions")  # one file per indicator
MAX_LOST_COUNTRIES = 0.03
MAX_MEDIAN_CHANGE = 0.05  # typical revision of values both versions have


def decode(series: list) -> dict:
    first, *values = series
    return {first + i: v for i, v in enumerate(values) if v is not None}


def find_problems(old: dict, new: dict) -> list:
    problems = []
    for key, old_countries in old["metrics"].items():
        new_countries = new["metrics"].get(key, {})
        lost = sorted(set(old_countries) - set(new_countries))
        if len(lost) > MAX_LOST_COUNTRIES * len(old_countries):
            problems.append(f"{key}: {len(lost)} places disappeared ({', '.join(lost[:8])})")
            continue
        old_last, new_last = (max(s[0] + len(s) - 2 for s in c.values()) for c in (old_countries, new_countries))
        if new_last < old_last:
            problems.append(f"{key}: data now ends in {new_last}, was {old_last}")
        changes = []
        for iso3 in set(old_countries) & set(new_countries):
            before, after = decode(old_countries[iso3]), decode(new_countries[iso3])
            changes += [abs(after[y] - before[y]) / abs(before[y]) for y in before if y in after and before[y]]
        if statistics.median(changes) > MAX_MEDIAN_CHANGE:
            problems.append(f"{key}: values changed by {statistics.median(changes):.0%} on median; new base year or unit?")
    return problems


def read_folder(folder: Path) -> dict:
    return {"metrics": {path.stem: json.loads(path.read_text(encoding="utf-8"))["series"] for path in sorted(folder.glob("*.json"))}}


def main() -> None:
    problems, previous = [], Path(sys.argv[1])
    for name in FILES:
        problems += find_problems(*(json.loads((folder / name).read_text(encoding="utf-8")) for folder in (previous, DATA)))
    for name in FOLDERS:
        problems += find_problems(read_folder(previous / name), read_folder(DATA / name))
    for problem in problems:
        print(f"::error::{problem}")
    if problems:
        raise SystemExit("Refresh rejected; the published data stays as it is")
    print("Refresh looks consistent with the previous snapshot")


if __name__ == "__main__":
    main()
