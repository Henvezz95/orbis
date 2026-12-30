"""Checks on the data files; catches typos in the hand-edited event list."""
import csv
import json
import re
import sys
from datetime import date
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parent.parent / "data"
sys.path.insert(0, str(DATA.parent / "scripts"))
from audit_regions import PPP, Data, same_steps  # noqa: E402
from check_refresh import find_problems  # noqa: E402
from prepare_group_rules import natural_rule  # noqa: E402
from prepare_groups import combine, projection_limit  # noqa: E402
from prepare_regions import prepare, read_table  # noqa: E402
from region_data import ENDS_EARLY, EUROSTAT, FEW_REGIONS, OECD, flag_list, load_list, load_series, with_corrections  # noqa: E402
from prepare_data import decode, fill_gaps  # noqa: E402
from prepare_imf import join, last_recorded_year, missing_levels, missing_years, read_coverage, read_weo  # noqa: E402
from prepare_owid import Unusable, read_columns, without_errors  # noqa: E402
from prepare_world_regions import conversion_factors  # noqa: E402
from un_projections import COMPARED_YEARS, LAST_ESTIMATE, EditionChanged, find_limits, recorded_only  # noqa: E402
from build import DIST, EUROPE_INCLUDED, WORLD_REGIONS_INCLUDED, build, check_names, data_files, region_places  # noqa: E402

EVENT_TYPES = {"war", "famine", "disaster", "economic", "political", "epidemic", "demographic"}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def test_local_events_are_valid():
    names = {**load("indicators.json")["names"], **load("regions.json")["regions"], **load("world_regions.json")["regions"]}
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


def key_of(chart):
    return chart.get("id", chart["slug"])


def test_owid_catalogue_matches_chart_list():
    charts = load("owid_charts.json")
    listed = {key_of(chart) for chart in charts}
    assert len(listed) == len(charts)
    entries = load("owid_catalogue.json")
    assert {key_of(e) for e in entries} <= listed
    assert len(entries) >= 0.9 * len(listed)
    for entry in entries:
        assert entry["unit"] and entry["source"] and entry["format"] in {"percent", "dollar", "number", "temperature"}, entry
        assert 1960 <= entry["years"][0] <= entry["years"][1] < date.today().year, entry
        assert entry["size"] > 1000, entry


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


def test_errors_of_the_source_are_left_out():
    values = {("ITA", 2000): 50, ("ITA", 2001): 6990, ("ITA", 2002): 60, ("ITA", 2030): 70, ("OMN", 2000): 40, ("OMN", 2001): 1}
    chart = {"limits": [0, 100], "until": 2025, "leave_out": {"OMN": {"years": [2001], "why": "it must be an error"}}}
    assert without_errors(values, chart) == {("ITA", 2000): 50, ("ITA", 2002): 60, ("OMN", 2000): 40}


def test_notes_used_by_owid_charts_exist():
    about, used = load("notes.json")["about"], {key for chart in load("owid_charts.json") for key in chart.get("notes", [])}
    assert used == set(about)
    sources = load("notes.json")["sources"]
    assert all(name in sources for note in about.values() for name in note.get("sources", "").split())


def test_indicators_are_recognized_under_another_name():
    np = pytest.importorskip("numpy")
    from review_owid import YEARS, likeness
    chance = np.random.default_rng(1)
    water = np.where(chance.random(40 * YEARS) < 0.8, chance.uniform(5, 90, 40 * YEARS), np.nan)
    compare = lambda x, correlation=1: likeness(x, water, correlation, 40)
    assert compare(water / 1000) == "same numbers"                              # another unit
    assert compare(100 - water, -1) == "same numbers"                           # "without access" and "with access"
    assert compare(water * chance.normal(1, 0.05, len(water)), 0.99) == "nearly the same"  # another publisher
    of_the_world = (water.reshape(40, YEARS) / np.arange(1, YEARS + 1) ** 2).ravel()
    assert compare(of_the_world, 0.96) == "same map every year"                 # a share of the world's total
    assert compare(chance.uniform(5, 90, len(water)), 0.1) == ""


def test_owid_review_covers_every_chart_once():
    with (Path(__file__).parent.parent / "data" / "owid_review.csv").open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    found = {row["slug"]: row["found"] for row in rows}
    assert len(found) == len(rows)
    assert {key_of(chart) for chart in load("owid_charts.json")} == {slug for slug, f in found.items() if f == "in the app"}
    assert all(row["decision"] for row in rows if row["found"] == "new")


def test_contradictory_owid_values_are_rejected():
    with pytest.raises(Unusable):
        read_columns("entity,code,year,v\nItaly,ITA,2000,1\nItaly,ITA,2000,2\n", {"ITA"})


def test_regions_match_map_and_countries():
    data, shapes = load("regions.json"), load("region_map.json")["regions"]["objects"]["regions"]["geometries"]
    names = load("indicators.json")["names"]
    assert {shape["id"] for shape in shapes} == set(data["regions"])
    assert {region["country"] for region in data["regions"].values()} <= set(names)
    places = set(data["regions"]) | set(names) | {"EU27"}
    for key, series in all_series(EUROSTAT).items():
        assert sum(place in data["regions"] for place in series) >= 200, key
        assert set(series) <= places, key
        assert all(values[1] is not None and values[-1] is not None for values in series.values()), key


def test_world_regions_match_map_and_countries():
    data, shapes = load("world_regions.json"), load("world_region_map.json")["objects"]
    names = load("indicators.json")["names"]
    assert {shape["id"] for shape in shapes["regions"]["geometries"]} == set(data["regions"])
    countries = {region["country"] for region in data["regions"].values()}
    assert countries <= set(names)
    assert countries.isdisjoint(shape["id"] for shape in shapes["neighbours"]["geometries"])
    for key, series in all_series(OECD).items():
        assert sum(place in data["regions"] for place in series) >= 300, key
        assert set(series) <= set(data["regions"]) | countries, key
        assert all(values[1] is not None and values[-1] is not None and values[0] + len(values) - 2 < date.today().year
                   for values in series.values()), key


def all_series(name):
    return {entry["key"]: load_series(name, entry["key"]) for entry in load_list(name)}


def test_regional_indicators_are_described():
    """Each has a definition and, if it is not one of the main ones, everything the app's list needs."""
    themes = {"economy", "work", "population", "health", "education", "environment", "food", "society"}
    world = {code for code, *_ in load("indicators.json")["wdi"]["list"]} | {f"owid:{key_of(e)}" for e in load("owid_catalogue.json")}
    main = (DATA.parent / "src" / "js" / "30_region_metrics.js").read_text(encoding="utf-8")
    oecd = {entry["key"] for entry in load_list(OECD)}
    for name, prefix in ((EUROSTAT, "eu_"), (OECD, "oe_")):
        entries = load_list(name)
        assert len({entry["key"] for entry in entries}) == len(entries)
        for entry in entries:
            key = entry["key"]
            assert key.startswith(prefix) and entry["table"], key
            about = [entry["about"]] if isinstance(entry["about"], str) else entry["about"]
            assert all(text.endswith(".") and 20 < len(text) < 700 for text in about), key
            assert entry["limits"][0] < entry["limits"][1], key
            assert all(rule["why"] and not rule["why"].endswith(".") for rule in entry.get("leave_out", [])), key
            assert ("name" in entry) != (f'key: "{key}"' in main), key
            if "name" in entry:
                assert entry["theme"] in themes and entry["group"] and entry["unit"], key
                assert entry.get("world") is None or entry["world"] in world or entry["world"] in load("indicators.json")["metrics"], key
                assert entry.get("oecd") is None or entry["oecd"] in oecd, key


def test_marks_of_the_publisher_are_kept_by_country():
    values = {"AA1": {2000: 1, 2001: 2, 2002: 3}, "AA2": {2000: 1, 2001: 2, 2002: 3}, "BB1": {2001: 1, 2002: 2}}
    flags = {"AA1": {2000: "b", 2001: "bu"}, "AA2": {2001: "b"}, "BB1": {2001: "b", 2002: "e"}}
    country_of = {"AA1": "AAA", "AA2": "AAA", "BB1": "BBB"}
    # A break needs something before it, and a country stands for its regions only if they agree
    assert flag_list(flags, values, country_of) == [["b", "2001", "AAA*"], ["u", "2001", "AA1"], ["e", "2002", "BB1"]]


def test_gdp_of_regions_adds_up():
    """Regional GDP summed over a country is close to the national figure of the same table."""
    data = load("world_regions.json")
    gdp, population = load_series(OECD, "oe_gdp"), load_series(OECD, "oe_population")
    value = lambda series, year: series[year - series[0] + 1] if series[0] <= year <= series[0] + len(series) - 2 else None
    for country in ("USA", "ITA", "JPN", "BRA", "CAN", "AUS", "DEU"):
        for series in (gdp, population):
            parts = [value(series[code], 2019) for code, r in data["regions"].items() if r["country"] == country and code in series]
            assert abs(sum(parts) / value(series[country], 2019) - 1) < 0.02, country


def test_conversions_must_agree_within_a_country():
    nominal, countries = {"A1": {2000: 10.0}, "A2": {2000: 20.0}}, {"A1": "AAA", "A2": "AAA"}
    assert conversion_factors(nominal, {"A1": {2000: 15.0}, "A2": {2000: 30.0}}, countries) == {"AAA": {2000: 1.5}}
    with pytest.raises(ValueError):
        conversion_factors(nominal, {"A1": {2000: 15.0}, "A2": {2000: 32.0}}, countries)


def test_regional_income_and_gdp_agree_between_the_sources():
    """Both come from the same accounts: every region is as far from the other source as all others are."""
    data = Data()
    for ours, theirs in (("eu_income", "oe_income"), ("eu_gdp", "oe_gdppc"), ("eu_gdp_pps", PPP)):
        a, b = data.series[ours], data.series[theirs]
        ratios = {place: b[place][2022] / a[place][2022] for place in a if 2022 in a[place] and 2022 in b.get(place, {})}
        usual = sorted(ratios.values())[len(ratios) // 2]
        assert len(ratios) > 150 and not {place for place, ratio in ratios.items() if abs(ratio / usual - 1) > 0.15}, ours


def test_corrections_stop_when_the_source_is_right():
    rule = {"places": "BGR*", "times": 2, "while": ["BGR", 2022, 100], "why": "Half"}
    countries = {"BG41": "BGR", "RO32": "ROU"}
    wrong = {"BGR": {2021: 50, 2022: 60}, "BG41": {2022: 90}, "RO32": {2022: 90}}
    values, notes = with_corrections([rule], wrong, countries)
    assert values == {"BGR": {2021: 100, 2022: 120}, "BG41": {2022: 180}, "RO32": {2022: 90}}
    assert notes == [["2021–2022", "Half", "BGR*"]]
    assert with_corrections([rule], values, countries) == (values, [])
    with pytest.raises(ValueError):  # nothing shows whether the error is still there
        with_corrections([rule], {"BG41": {2022: 90}}, countries)


def test_projections_are_recognised():
    assert same_steps({2000 + i: 70 + 0.21 * i for i in range(10)}) == (9, 2000, 2009)
    assert same_steps({2000: 70.0, 2001: 70.4, 2002: 70.3, 2003: 70.9, 2004: 70.2})[0] < 2


def test_regions_in_both_lists_are_found_once():
    places = region_places()
    europe, world = ({(name, country) for _, name, country, *_ in places[key]} for key in ("regions", "oecd"))
    assert not europe & world
    assert {("Texas", "USA"), ("Bavaria", "DEU")} <= world


def test_bandwidth_budget_and_split_assets():
    import gzip
    out = build()
    dist = out.parent
    raw = out.read_bytes()
    gz = gzip.compress(raw, compresslevel=9)
    assert len(gz) < 430_000, f"index.html gzipped too large: {len(gz)} bytes"
    for rel in ("catalogue.json", "metrics/real.json", "metrics/ppp.json", "sw.js", "regions/eu_life.json", "world-regions/oe_ghg.json"):
        assert (dist / rel).exists(), f"Missing split asset: {rel}"
    cat = json.loads((dist / "catalogue.json").read_text(encoding="utf-8"))
    assert len(cat["wdi"]["list"]) > 1000 and len(cat["owid"]) > 500
    for name, included, listed in (("regions", EUROPE_INCLUDED, EUROSTAT), ("world-regions", WORLD_REGIONS_INCLUDED, OECD)):
        first = json.loads((dist / f"{name}.json").read_text(encoding="utf-8"))
        assert set(first["indicators"]) == set(included)
        assert all(content["source"] and content["about"] for content in first["indicators"].values())
        assert [row["key"] for row in first["list"]] == [entry["key"] for entry in load_list(listed)]
        for row in first["list"]:
            assert row["key"] in included or row["file"][0] == (dist / name / f"{row['key']}.json").stat().st_size
    assert set(cat["regionIndicators"]) == {"regions", "oecd"}


def test_a_correction_changes_the_address_of_a_file():
    build()
    file = DIST / "imf" / "debt.json"
    before = data_files()
    file.write_text(file.read_text(encoding="utf-8").replace("1", "2", 1), encoding="utf-8")  # same length
    after = data_files()
    assert before["imf/debt.json"][0] == after["imf/debt.json"][0] and before["imf/debt.json"][1] != after["imf/debt.json"][1]
    assert {name for name in before if before[name] != after[name]} == {"imf/debt.json"}
    build()


def test_regional_values_are_read_strictly():
    table = {"id": ["unit", "geo", "time"], "size": [1, 2, 3], "value": {"0": 0, "2": 1.5, "4": 1.2, "5": 9},
             "dimension": {"geo": {"category": {"index": {"SI03": 0, "ITH5": 1}}},
                           "time": {"category": {"index": {"2020": 0, "2021": 1, "2099": 2}}}}}
    assert read_table(table) == ({"SI03": {2020: 0}, "ITH5": {2021: 1.2}}, {})  # blanks and future years are left out
    marked = {**table, "status": {"0": "bu", "4": "f"}}
    assert read_table(marked) == ({"SI03": {2020: 0}}, {"SI03": {2020: "bu"}})  # and so are forecasts
    with pytest.raises(ValueError):
        read_table({**table, "size": [2, 2, 3]})


def test_implausible_regional_values_are_dropped():
    series = {f"A{i:03}": {year: 1.5 for year in range(2010, 2020)} for i in range(300)}
    series["A000"][2015] = 0.0
    series["A003"] = {2000: 1.5, 2001: 1.5}  # too old to compare
    ids, country_of = {code: code for code in series}, {code: "AAA" for code in series}
    entry = {"key": "eu_fertility", "limits": [0.3, 10], "leave_out": [{"places": "A002", "from": 2018, "why": "a reason"}]}
    content = prepare(entry, series, {}, ids, country_of)
    assert content["series"]["A000"][6] is None and content["series"]["A001"][6] == 1.5
    assert len(content["series"]["A002"]) == 1 + 8
    assert content["removed"] == [["2015", "The source has 0, which is not plausible", "A000"], ["2018–2019", "a reason", "A002"]]
    assert "A003" not in content["series"]
    assert content["not_shown"] == [["2000–2001", ENDS_EARLY, "A003"]]
    series["A004"][2005] = 1.5  # one region alone does not start the series
    assert [FEW_REGIONS, "A004"] in [note[1:] for note in prepare(entry, series, {}, ids, country_of)["not_shown"]]
    with pytest.raises(ValueError):
        prepare(entry, {code: {2010: 0.0} for code in series}, {}, ids, country_of)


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


def test_un_projections_are_left_out():
    data = load("indicators.json")
    limits = data["lastRecorded"]
    codes = {"population": "SP.POP.TOTL", "fertility": "SP.DYN.TFRT.IN", "lifeexp": "SP.DYN.LE00.IN"}
    for key, code in codes.items():
        limit, own = limits[code][0], limits[code][1].split()
        assert {"ITA", "DEU", "USA", "JPN"} <= set(own) and not {"NGA", "UKR", "IND", "WLD"} & set(own)
        for iso3, (first, *values) in data["metrics"][key].items():
            assert iso3 in own or first + len(values) - 1 <= limit, (key, iso3)
    assert limits["SM.POP.NETM"] == limits["SP.POP.65UP.TO.ZS"] == [limits["SP.POP.TOTL"][0]]
    assert limits["EN.POP.DNST"] == limits["SP.POP.TOTL"]
    assert not {"SP.URB.TOTL.IN.ZS", "NY.GDP.MKTP.CD", "SH.DYN.MORT"} & set(limits)


def test_un_projections_are_found_by_comparing():
    """AAA follows the UN; BBB has its own figures, one of them equal by chance; CCC is not in the UN's file."""
    columns = ("NetMigrations", "TPopulation1July", "TFR", "LEx", "LExFemale", "LExMale", "CBR", "CDR",
               "Q1560Female", "Q1560Male")
    un = {iso3: {year: dict.fromkeys(columns, "2.5") for year in COMPARED_YEARS} for iso3 in ("AAA", "BBB", "DDD")}
    catalogue = [{"id": "SM.POP.NETM", "sourceOrganization": "World Population Prospects, United Nations (UN)"},
                 {"id": "EN.URB.LCTY", "sourceOrganization": "World Urbanization Prospects 2018, United Nations (UN)"},
                 {"id": "NY.GDP.MKTP.CD", "sourceOrganization": "National accounts"}]
    years = [*COMPARED_YEARS, LAST_ESTIMATE + 1]

    def load_wb(code, value=2.5):
        value *= 1000 if code in ("SP.POP.TOTL", "SM.POP.NETM") else 1
        same = {year: value for year in years}
        own = same if code == "SM.POP.NETM" else {**same, LAST_ESTIMATE - 1: value * 1.1, years[-1]: value * 1.2}
        return {"AAA": same, "BBB": own, "CCC": same, "DDD": same, "WLD": own}

    limits = find_limits(catalogue, load_wb, un)
    assert limits["SM.POP.NETM"] == [LAST_ESTIMATE] and limits["EN.URB.LCTY"] == [2018]
    assert limits["SP.DYN.TFRT.IN"] == limits["SP.POP.GROW"] == [LAST_ESTIMATE, "BBB"]
    assert "NY.GDP.MKTP.CD" not in limits
    kept = recorded_only(load_wb("SP.DYN.TFRT.IN"), limits["SP.DYN.TFRT.IN"])
    assert {iso3: max(values) for iso3, values in kept.items()} == {
        iso3: LAST_ESTIMATE + (iso3 == "BBB") for iso3 in ("AAA", "BBB", "CCC", "DDD", "WLD")}
    with pytest.raises(EditionChanged):
        find_limits(catalogue, lambda code: load_wb(code, value=2.6), un)


def test_imf_series_are_well_formed():
    data, names = load("imf.json"), load("indicators.json")["names"]
    built = date.fromisoformat(data["meta"]["built"])
    assert len(data["gaps"]["inflation"]) > 60 and all("TWN" in series for series in data["gaps"].values())
    for key, series in {**data["metrics"], **data["gaps"]}.items():
        assert data["meta"]["sources"][key].startswith("International Monetary Fund, "), key
        assert len(series) > 150 or key in data["gaps"], key
        assert set(series) <= set(names) - {"WLD"}, key
        for iso3, (first, *values) in series.items():
            assert 1960 <= first and first + len(values) - 1 < built.year, (key, iso3)
            assert values[0] is not None and values[-1] is not None, (key, iso3)
    for key in ("debt", "balance", "spending", "revenue"):
        assert set(data["groups"][key]) == {"EMU", "EUU"}, key


def test_gaps_are_filled_where_the_sources_agree():
    own = {2000: 100, 2001: 110, 2002: 120}
    assert missing_levels(own, {1999: 92, 2000: 101, 2001: 110, 2003: 130}, same_unit=True) == {1999: 92, 2003: 130}
    assert missing_levels(own, {1999: 180, 2000: 200, 2001: 220}, same_unit=True) == {}  # twice as high
    assert missing_levels(own, {1999: 180, 2000: 200, 2001: 220}, same_unit=False) == {1999: 90}  # another unit, same growth
    assert missing_levels(own, {1999: 180, 2000: 200, 2001: 300}, same_unit=False) == {}
    metrics = {"gdp": {"AAA": [2000, 1, 2], "BBB": [2000, 1, 2]}}
    source = {"replaced": ["BBB"], "built_in": {"gdp": {"AAA": [1999, 9, 9], "BBB": [2001, 5, 6], "CCC": [2005, 7]}}}
    assert fill_gaps(metrics, source) == {"gdp": {"AAA": [[1999, 1999]], "BBB": [[2001, 2002]], "CCC": [[2005, 2005]]}}
    assert metrics == {"gdp": {"AAA": [1999, 9, 1, 2], "BBB": [2001, 5, 6], "CCC": [2005, 7]}}


def test_taiwan_has_the_main_indicators():
    """The World Bank leaves it out, so these come from the IMF and the UN."""
    bundle = load("indicators.json")
    for key, countries in bundle["metrics"].items():
        assert "TWN" in countries or key == "hdi", key
    assert 30000 < bundle["metrics"]["gdppc_nom"]["TWN"][-1] < 60000
    for by, indicators in bundle["filled"].items():
        for key, places in indicators.items():
            for place, years in places.items():
                values = decode(bundle["metrics"][key][place])
                assert all(set(range(a, b + 1)) <= set(values) for a, b in years), (by, key, place)


def test_imf_estimates_are_left_out():
    assert [last_recorded_year(text) for text in ("2025", "FY2024/25", None, "0")] == [2025, 2024, 0, 0]
    observations = "".join(f'<Obs TIME_PERIOD="{year}" OBS_VALUE="{year - 2000}"/>' for year in range(2019, 2032))
    xml = f"""<Data PUBLICATION_DATE="2026-10-13T02:00:00Z">
        <Group COUNTRY="ITA" INDICATOR="X" LATEST_ACTUAL_ANNUAL_DATA="2021"/><Group COUNTRY="VEN" INDICATOR="X"/>
        <Group COUNTRY="KOS" INDICATOR="X" LATEST_ACTUAL_ANNUAL_DATA="FY2019/20"/>
        {"".join(f'<Series COUNTRY="{code}" INDICATOR="X">{observations}</Series>' for code in ("ITA", "VEN", "KOS"))}</Data>"""
    series, _, release = read_weo(xml.encode(), {"ITA", "VEN", "XKX"})
    assert series == {"X": {"ITA": {2019: 19.0, 2020: 20.0, 2021: 21.0}, "XKX": {2019: 19.0}}}
    assert release == date(2026, 10, 13)
    # A group ends with the first of its members to do so
    xml = xml.replace('Series COUNTRY="VEN"', 'Series COUNTRY="G119"').replace('INDICATOR="X"', 'INDICATOR="PCPIPCH"')
    series, _, _ = read_weo(xml.encode(), {"G7"}, {"G7": ["ITA", "XKX"]})
    assert series == {"PCPIPCH": {"G7": {2019: 19.0}}}


def test_un_gaps_are_well_formed():
    data = load("un.json")
    codes = {code for code, *_ in load("indicators.json")["wdi"]["list"]}
    assert set(data["gaps"]) <= codes and all("TWN" in places for places in data["gaps"].values())
    for places in data["gaps"].values():
        assert all(first == 1960 and first + len(values) - 1 == LAST_ESTIMATE for first, *values in places.values())


def test_imf_datasets_join_where_they_agree():
    long = {1990: 40, 1991: 41, 1992: 42, 1993: 43, 1994: 44, 1995: 45}
    recent = {1991: 60, 1992: 42.5, 1993: 43, 1994: 44, 1995: 50, 1996: 51}
    assert join({y: v for y, v in recent.items() if y != 1995}, long) == {
        1990: 40, 1991: 41, 1992: 42.5, 1993: 43, 1994: 44, 1996: 51}
    # No common ground: never a mixture of the two
    assert join({2000 + i: 90 for i in range(20)}, {1990 + i: 30 for i in range(30)}) == {2000 + i: 90 for i in range(20)}
    assert join({2024: 90, 2025: 91}, {1990 + i: 30 for i in range(35)}) == {1990 + i: 30 for i in range(35)}


def test_gaps_are_filled_only_from_a_consistent_source():
    assert missing_years({}, {2000: 5}) == {2000: 5}
    assert missing_years({2001: 5.0}, {2000: 4, 2001: 5.5, 2002: 6}) == {2000: 4, 2002: 6}
    assert missing_years({2001: 5.0}, {2000: 4, 2001: 50, 2002: 6}) == {}


def test_imf_coverage_changes_are_found():
    """From central to whole government: the earlier years are not comparable."""
    entities = json.dumps({"dimensions": {"entities": {"values": [
        {"id": 1, "code": "FRA"}, {"id": 2, "code": "OWID_KOS"}, {"id": 3, "code": "KEN"}]}}})
    marks = {"entities": [1, 1, 1, 2, 3], "years": [1976, 1977, 1978, 1990, 1990], "values": [0, 0, 1, 1, 0]}
    assert read_coverage(json.dumps(marks), entities) == {"FRA": 1978, "XKX": 1990}
    with pytest.raises(ValueError):
        read_coverage(json.dumps({"entities": [1, 1, 1], "years": [1976, 1977, 1978], "values": [0, 1, 0]}), entities)


def test_imf_lines_have_no_false_leaps():
    spending = load("imf.json")["metrics"]["spending"]
    for country, first_year in {"FRA": 1978, "ITA": 1968, "DEU": 1970, "SWE": 1980}.items():
        first, *values = spending[country]
        assert first >= first_year, country
        assert all(abs(b - a) < 10 for a, b in zip(values, values[1:]) if None not in (a, b)), country


def group_files():
    return load("groups.json"), load("group_values.json"), load("group_rules.json")


def test_groups_are_well_formed():
    listed, values, _ = group_files()
    names = load("indicators.json")["names"]
    groups = {g["id"]: g for g in values["groups"]}
    assert [g["id"] for g in listed] == list(groups) and not set(groups) & set(names)
    for gid, group in groups.items():
        members = group["members"].split()
        assert len(members) == len(set(members)) >= 5 and set(members) <= set(names) - {"WLD"}, gid
    sizes = {gid: len(groups[gid]["members"].split()) for gid in ("EUU", "EMU", "G7", "BRICS", "ASEAN", "OED", "NATO", "ARB")}
    assert sizes == {"EUU": 27, "EMU": 21, "G7": 7, "BRICS": 11, "ASEAN": 11, "OED": 38, "NATO": 32, "ARB": 22}
    assert set(load("small_places.json")) <= set(names)


def test_group_values_fit_their_members():
    """Sums and averages of the members, whether published or calculated."""
    _, values, _ = group_files()
    bundle = load("indicators.json")
    metrics, limits = bundle["metrics"], bundle["lastRecorded"]
    at = lambda series, year: dict(enumerate(series[1:], start=series[0])).get(year)
    for group in values["groups"]:
        gid, members = group["id"], group["members"].split()
        for key in ("population", "gdp"):
            total = values["metrics"][key].get(gid)
            parts = [at(metrics[key][m], 2023) if m in metrics[key] else None for m in members]
            if total and None not in parts and at(total, 2023):
                assert abs(sum(parts) / at(total, 2023) - 1) < 0.02, (gid, key)  # some continents have a few more territories
        low, high = (f(at(metrics["lifeexp"][m], 2022) for m in members) for f in (min, max))
        assert low < at(values["metrics"]["lifeexp"][gid], 2022) < high, gid
        # Later years need statistics of their own for (nearly) all the people
        population = values["metrics"]["population"][gid]
        last, own = limits["SP.POP.TOTL"][0], set(limits["SP.POP.TOTL"][1].split())
        people = {m: at(metrics["population"][m], last) for m in members}
        projected = sum(n for m, n in people.items() if m not in own) / sum(people.values())
        assert projected < 0.01 or population[0] + len(population) - 2 <= last, gid
    assert values["origin"]["gdp"]["EUU"] == "wb" and values["origin"]["gdp"]["ASEAN"] == "sum"


def test_published_totals_may_include_a_few_projections():
    limits, population = {"X": [2023, "BIG"]}, {"BIG": {2023: 1000.0}, "TINY": {2022: 5.0}, "MID": {2023: 50.0}}
    assert projection_limit(limits, "X", ["BIG", "TINY"], population) is None  # 0.5%: all years stay
    assert projection_limit(limits, "X", ["BIG", "MID"], population) == [2023]
    assert projection_limit(limits, "X", ["BIG", "GONE"], population) == [2023]  # unknown size
    assert projection_limit({"X": [2023]}, "X", ["BIG"], population) == [2023]  # projections for everyone
    assert projection_limit({}, "X", ["BIG"], population) is None


def test_notes_are_about_existing_places_and_indicators():
    notes, remarks, bundle = load("notes.json"), load("world_bank_notes.json"), load("indicators.json")
    codes = [code for code, *_ in bundle["wdi"]["list"]] + ["medage", "hdi", "imf:debt", "imf:spending", "imf:revenue", *all_series(EUROSTAT), *all_series(OECD)]
    for topic, pattern in notes["topics"].items():
        assert any(re.match(pattern, code) for code in codes), topic
    regions = {*load("regions.json")["regions"], *load("world_regions.json")["regions"]}
    for note in notes["notes"]:
        assert note.get("place", "WLD") in {*bundle["names"], *regions} and note["text"].endswith("."), note
        assert set(note["topics"].split()) <= set(notes["topics"]) and set(note["sources"].split()) <= set(notes["sources"]), note
    places = {*remarks["exchange"], *remarks["ppp"].split(), *remarks["joined"], *remarks["breaks"]}
    assert len(places) > 50 and places <= set(bundle["names"])


def test_vatican_city_has_only_its_population():
    bundle, values = load("indicators.json"), load("group_values.json")
    assert [key for key, places in bundle["metrics"].items() if "VAT" in places] == ["population"]
    assert 0.3 < bundle["metrics"]["population"]["VAT"][-1] < 1  # thousands
    assert not any("VAT" in group["members"].split() for group in values["groups"])


def test_groups_need_data_from_every_member():
    values = {"AAA": {2000: 1.0, 2001: 2.0, 2004: 4.0}, "BBB": {2001: 4.0, 2002: 5.0, 2004: 8.0}}
    assert combine(values, ["AAA", "BBB"], None) == {2001: 6.0, 2004: 12.0}
    weights = {"AAA": {2001: 3.0}, "BBB": {2001: 1.0}}  # also used for the three years after
    assert combine(values, ["AAA", "BBB"], weights) == {2001: 2.5, 2004: 5.0}
    assert combine(values, ["AAA", "BBB"], {"AAA": {2001: 3.0}}) == {}
    assert combine(values, ["AAA", "CCC"], None) == {}


def test_group_rules_follow_the_denominator():
    names = {code: name for code, name, _ in load("indicators.json")["wdi"]["list"]}
    rule = lambda code, method="Weighted average": natural_rule(code, names[code], method, names, {
        "NY.GDP.MKTP.KD": "Gap-filled total", "NY.GDP.PCAP.KD": "Weighted average"})
    assert rule("NY.GDP.MKTP.CD", "Gap-filled total") == "sum"
    assert rule("NE.EXP.GNFS.ZS") == "gdp" and rule("IT.NET.USER.ZS") == "population"
    assert rule("SP.DYN.IMRT.IN") == "births" and rule("SL.UEM.TOTL.ZS") == "labor"
    assert rule("SL.TLF.CACT.FE.ZS") == "women" and rule("SP.ADO.TFRT") == "women_15_19"
    assert rule("NY.GDP.MKTP.KD.ZG") == "growth:NY.GDP.MKTP.KD" and rule("NY.GDP.PCAP.KD.ZG") == "growth:NY.GDP.PCAP.KD"
    assert rule("FP.CPI.TOTL.ZG", "Median") == "median"
    for code in ("SI.POV.GINI", "NY.GDP.MKTP.CN", "PA.NUS.FCRF", "GOV_WGI_CC_EST", "EN.BIR.THRD.NO"):
        assert rule(code) is None, code


def test_group_rules_are_complete():
    _, _, rules = group_files()
    codes = {code for code, _, _ in load("indicators.json")["wdi"]["list"]}
    simple = {"sum", "median", "average"}
    assert set(rules["rules"]) <= simple | set(rules["weights"])
    assert {chart.get("combine") for chart in load("owid_catalogue.json")} <= simple | set(rules["weights"]) | {None}
    factors = {f.lstrip("-") for _, products in rules["weights"].values() for product in products for f in product}
    assert {f for f in factors if not f.startswith("owid:")} <= codes
    assert set(rules["growth"].values()) <= set(rules["rules"]["sum"]) | set(rules["rules"]["population"])


# ---- Borders: the three maps must agree, see scripts/borders.py ----
def shapes_of(topology):
    """{(kind, id): [polygon, ...]}, a polygon being a list of rings of (longitude, latitude)."""
    (sx, sy), (tx, ty) = topology["transform"]["scale"], topology["transform"]["translate"]
    arcs = []
    for arc in topology["arcs"]:
        x = y = 0
        arcs.append([((x := x + dx) * sx + tx, (y := y + dy) * sy + ty) for dx, dy in arc])
    ring = lambda ids: [point for i in ids for point in (arcs[i] if i >= 0 else arcs[~i][::-1])]
    return {(kind, item["id"]): [[ring(ids) for ids in polygon] for polygon in (item["arcs"] if item["type"] == "MultiPolygon" else [item["arcs"]])]
            for kind, collection in topology["objects"].items() for item in collection["geometries"]}


def places_at(shapes, x, y):
    def is_inside(rings):
        return sum((y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1
                   for ring in rings for (x1, y1), (x2, y2) in zip(ring, ring[1:])) % 2 == 1
    return {code for (_, code), polygons in shapes.items() if any(is_inside(rings) for rings in polygons)}


MAPS = {
    "world": lambda: shapes_of(load("world_map.json")),
    "OECD": lambda: shapes_of(load("world_region_map.json")),
    "Europe": lambda: {**shapes_of(load("region_map.json")["regions"]), **shapes_of(load("region_map.json")["neighbours"])}
}
BORDERS = {  # longitude, latitude, then what the world, OECD and Europe maps must show (None: not on that map)
    "Crimea": (34.2, 45.3, "UKR", "UKR", "UKR"),
    "Northern Cyprus": (33.4, 35.27, "CYP", "CY00", "CY00"),
    "Gaza": (34.40, 31.42, "PSE", "PSE", "PSE"),
    "West Bank": (35.25, 32.1, "PSE", "PSE", "PSE"),
    "Golan Heights": (35.78, 33.0, "golan_heights", "golan_heights", "golan_heights"),
    "Western Sahara": (-13.5, 25.5, "western_sahara", "western_sahara", "western_sahara"),
    "Kosovo": (20.9, 42.55, "XKX", "XKX", "XK00"),
    "Abkhazia": (41.2, 43.0, "GEO", "GEO", "GEO"),
    "Transnistria": (29.55, 46.9, "MDA", "MDA", "MDA"),
    "Taiwan": (121, 23.8, "TWN", "TWN", None),
    "Somaliland": (45, 9.6, "SOM", "SOM", None),
    "Kashmir, Pakistan": (74.8, 35.8, "jammu_kashmir_pakistan", "jammu_kashmir_pakistan", None),
    "Aksai Chin": (79.3, 35.2, "aksai_chin", "aksai_chin", None),
    "Abyei": (28.5, 9.7, "abyei", "abyei", None),
}


@pytest.mark.parametrize("index, name", list(enumerate(MAPS)))
def test_all_maps_draw_the_same_borders(index, name):
    shapes = MAPS[name]()
    for place, (x, y, *expected) in BORDERS.items():
        if expected[index]:
            assert places_at(shapes, x, y) == {expected[index]}, place
    if name == "OECD":  # figures for a region that lies in a disputed area
        assert places_at(shapes, 75, 33.8) == {"IN01", "jammu_kashmir_india"}
        assert places_at(shapes, 94.5, 28.2) == {"IN07", "arunachal_pradesh"}


def test_every_place_is_on_the_map():
    names, dots, areas = load("indicators.json")["names"], load("small_places.json"), load("disputed_areas.json")
    shapes = shapes_of(load("world_map.json"))
    countries = {code for kind, code in shapes if kind == "countries"}
    assert countries | set(dots) == set(names) - {"WLD"} | {"ATA", "ATF"} and not countries & set(dots)
    assert {code for kind, code in shapes if kind == "disputed"} == set(areas)
    assert {area["region"] for area in areas.values() if "region" in area} <= set(load("world_regions.json")["regions"])


def test_border_notes_are_about_existing_places():
    notes = load("notes.json")
    known = {*load("indicators.json")["names"], *load("world_regions.json")["regions"], *load("regions.json")["regions"]}
    places = [place for note in notes["borders"] for place in note["places"].split()]
    assert len(places) == len(set(places)) and set(places) <= known
    assert all(set(note["sources"].split()) <= set(notes["sources"]) and note["text"].endswith(".") for note in notes["borders"])


def test_names_declared_twice_stop_the_build(tmp_path):
    first, second = tmp_path / "01_first.js", tmp_path / "02_second.js"
    first.write_text("const SIZE = 1;\nconst [left, right] = [1, 2];\nfunction draw() {\n  const local = 1;\n}\n", encoding="utf-8")
    second.write_text("let other = SIZE;\nfunction show() {\n  const local = 2;\n}\n", encoding="utf-8")
    check_names(tmp_path)
    second.write_text("const { width: right, SIZE = 2 } = {};\nasync function draw() {}\n", encoding="utf-8")
    with pytest.raises(ValueError) as error:
        check_names(tmp_path)
    assert str(error.value).splitlines()[1:] == [
        "  SIZE: 01_first.js:1, 02_second.js:1", "  right: 01_first.js:2, 02_second.js:1", "  draw: 01_first.js:3, 02_second.js:2"]
