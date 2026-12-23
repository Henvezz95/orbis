"""Checks on the data files; catches typos in the hand-edited event list."""
import json
import sys
from datetime import date
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parent.parent / "data"
sys.path.insert(0, str(DATA.parent / "scripts"))
from check_refresh import find_problems  # noqa: E402
from prepare_regions import prepare, read_table  # noqa: E402
from prepare_owid import Unusable, read_columns  # noqa: E402

EVENT_TYPES = {"war", "famine", "disaster", "economic", "political", "epidemic", "demographic"}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def test_local_events_are_valid():
    names = {**load("indicators.json")["names"], **load("regions.json")["regions"]}
    for event in load("events.json")["local"]:
        assert event["name"] and event["type"] in EVENT_TYPES, event
        assert event["countries"] and all(c in names for c in event["countries"]), event
        assert event["end"] is None or event["start"] <= event["end"], event


def test_series_are_well_formed():
    for key, countries in load("indicators.json")["metrics"].items():
        assert len(countries) > 150, key
        for iso3, (first_year, *values) in countries.items():
            assert 1960 <= first_year < date.today().year, (key, iso3)
            assert values[0] is not None and values[-1] is not None, (key, iso3)


def test_owid_catalogue_matches_chart_list():
    listed = {chart["slug"] for chart in load("owid_charts.json")}
    entries = load("owid_catalogue.json")
    assert {e["slug"] for e in entries} <= listed
    assert len(entries) >= 0.9 * len(listed)
    for entry in entries:
        assert entry["unit"] and entry["source"] and entry["format"] in {"percent", "dollar", "number"}, entry
        assert 1960 <= entry["years"][0] <= entry["years"][1] < date.today().year, entry


def test_owid_values_are_read_strictly():
    csv_text = """entity,code,year,value,owid_region
Italy,ITA,1959,1,Europe
Italy,ITA,2000,0,Europe
Italy,ITA,2001,,Europe
Italy,ITA,2002,n/a,Europe
Italy,ITA,2003,-1.5e-3,Europe
Italy,ITA,2100,9,Europe
Europe,,2000,5,
World,OWID_WRL,2000,7,
"""
    assert read_columns(csv_text, {"ITA", "WLD"}) == {
        "value": {("ITA", 2000): 0.0, ("ITA", 2003): -0.0015, ("WLD", 2000): 7.0}}


def test_contradictory_owid_values_are_rejected():
    with pytest.raises(Unusable):
        read_columns("entity,code,year,v\nItaly,ITA,2000,1\nItaly,ITA,2000,2\n", {"ITA"})


def test_regions_match_map_and_countries():
    data, shapes = load("regions.json"), load("region_map.json")["regions"]["objects"]["regions"]["geometries"]
    names = load("indicators.json")["names"]
    assert {shape["id"] for shape in shapes} == set(data["regions"])
    assert {region["country"] for region in data["regions"].values()} <= set(names)
    places = set(data["regions"]) | set(names) | {"EU27"}
    for key, series in data["metrics"].items():
        assert data["meta"]["sources"][key]
        assert sum(place in data["regions"] for place in series) > 200, key
        assert set(series) <= places, key
        assert all(values[1] is not None and values[-1] is not None for values in series.values()), key


def test_regional_values_are_read_strictly():
    table = {"id": ["unit", "geo", "time"], "size": [1, 2, 3], "value": {"0": 0, "2": 1.5, "4": 1.2, "5": 9},
             "dimension": {"geo": {"category": {"index": {"SI03": 0, "ITH5": 1}}},
                           "time": {"category": {"index": {"2020": 0, "2021": 1, "2099": 2}}}}}
    assert read_table(table) == {"SI03": {2020: 0}, "ITH5": {2021: 1.2}}  # blanks and future years are left out
    with pytest.raises(ValueError):
        read_table({**table, "size": [2, 2, 3]})


def test_implausible_regional_values_are_dropped():
    series = {f"A{i:03}": {year: 1.5 for year in range(2000, 2010)} for i in range(300)}
    series["A000"][2005] = 0.0
    ids = {code: code for code in series}
    packed = prepare("eu_fertility", series, (0.3, 10), ids)
    assert packed["A000"][6] is None and packed["A001"][6] == 1.5
    with pytest.raises(ValueError):
        prepare("eu_fertility", {code: {2000: 0.0} for code in series}, (0.3, 10), ids)


def test_refresh_guard():
    old = load("indicators.json")
    assert find_problems(old, old) == []
    rebased = json.loads(json.dumps(old))
    for series in rebased["metrics"]["gdppc"].values():
        series[1:] = [v and v * 1.2 for v in series[1:]]
    assert any("gdppc" in p and "base year" in p for p in find_problems(old, rebased))
    partial = json.loads(json.dumps(old))
    partial["metrics"]["u5mr"] = dict(list(partial["metrics"]["u5mr"].items())[:100])
    assert any("disappeared" in p for p in find_problems(old, partial))
