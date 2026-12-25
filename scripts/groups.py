"""The groups of countries that can join a comparison: data/groups.json, with all their members."""
import csv
import json

from common import DATA, RAW

WORLD = "WLD"
NOT_IN_GROUPS = {WORLD, "VAT"}  # with its 500 people and only a population, it would leave Europe without data


def load_groups(names: dict) -> list:
    """Adds the members of the continents, regions and income groups, which come from their publishers."""
    groups = json.loads((DATA / "groups.json").read_text(encoding="utf-8"))
    countries = json.loads((RAW / "wb_countries.json").read_text(encoding="utf-8"))[1]
    with open(RAW / "owid_continents.csv", encoding="utf-8", newline="") as f:
        continents = {row["code"].replace("OWID_KOS", "XKX"): row["owid_region"] for row in csv.DictReader(f)}
    for group in groups:
        if "members" in group:
            continue
        if "continent" in group:
            members = [c for c, continent in continents.items() if continent == group["continent"]]
        elif "region" in group:
            members = [c["id"] for c in countries if c["region"]["id"] == group["region"]]
        else:
            members = [c["id"] for c in countries if c["incomeLevel"]["id"] == group["income"]]
        group["members"] = " ".join(sorted(c for c in members if c in names and c not in NOT_IN_GROUPS))
    return groups
