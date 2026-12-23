"""Checks on the data files; catches typos in the hand-edited event list."""
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
EVENT_TYPES = {"war", "famine", "disaster", "economic", "political", "epidemic", "demographic"}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def test_local_events_are_valid():
    names = load("indicators.json")["names"]
    for event in load("events.json")["local"]:
        assert event["name"] and event["type"] in EVENT_TYPES, event
        assert event["countries"] and all(c in names for c in event["countries"]), event
        assert event["end"] is None or event["start"] <= event["end"], event


def test_series_are_well_formed():
    for key, countries in load("indicators.json")["metrics"].items():
        assert len(countries) > 150, key
        for iso3, (first_year, *values) in countries.items():
            assert 1960 <= first_year <= 2025, (key, iso3)
            assert values[0] is not None and values[-1] is not None, (key, iso3)
