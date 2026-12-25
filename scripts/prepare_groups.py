"""Values of the built-in indicators for groups of countries, such as the EU, in data/group_values.json.

Run after prepare_data.py. A published figure comes first: the World Bank's, then those in the charts
of Our World in Data. Without one, the members are combined, only for the years when all of them have
data. For the other indicators the browser does the same (src/js/04_groups.js).
"""
import json

from common import DATA, RAW
from groups import WORLD, load_groups
from prepare_data import STORE, decode, encode, load_owid_entities, load_wb, read_wb
from un_projections import recorded_only

UNITS = {"population": 1e3, "gdp": 1e6, "gdp_real": 1e6, "gdp_ppp": 1e6}  # of the values in indicators.json
CARRY_YEARS = 3  # a weight can be this old, as for the values shown in the app
MAX_PROJECTED = 0.01  # share of a group's people; also in src/js/04_data_store.js

# indicator -> World Bank code, chart of Our World in Data (name, column, factor), how to combine members
SOURCES = {
    "fertility": ("SP.DYN.TFRT.IN", ("children-born-per-woman", "fertility_rate_hist", 1), "population"),
    "population": ("SP.POP.TOTL", ("population", "population_historical", 1), "sum"),
    "gdp": ("NY.GDP.MKTP.CD", None, "sum"),
    "gdp_real": ("NY.GDP.MKTP.KD", None, "sum"),
    "gdp_ppp": ("NY.GDP.MKTP.PP.KD", None, "sum"),
    "gdppc": ("NY.GDP.PCAP.KD", None, "population"),
    "gdppc_nom": ("NY.GDP.PCAP.CD", None, "population"),
    "gdppc_ppp": ("NY.GDP.PCAP.PP.KD", None, "population"),
    "u5mr": ("SH.DYN.MORT", ("child-mortality", "child_mortality_rate", 10), "births"),
    "lifeexp": ("SP.DYN.LE00.IN", ("life-expectancy", "life_expectancy_0", 1), "population"),
    "hdi": (None, ("human-development-index", "hdi__sex_total", 1), "population"),
    "medage": (None, ("median-age", "median_age__sex_all__age_all__variant_estimates", 1), "ages"),
}


def carried(series: dict, year: int) -> float | None:
    return next((series[y] for y in range(year, year - CARRY_YEARS - 1, -1) if y in series), None)


def combine(values: dict, members: list, weights: dict | None) -> dict:
    """{year: sum, or average with these weights}, for the years when every member has data."""
    if not all(values.get(m) for m in members):
        return {}
    out = {}
    for year in sorted(set.intersection(*(set(values[m]) for m in members))):
        if weights is None:
            out[year] = sum(values[m][year] for m in members)
            continue
        shares = [carried(weights.get(m, {}), year) for m in members]
        if all(shares):
            out[year] = sum(values[m][year] * share for m, share in zip(members, shares)) / sum(shares)
    return out


def projection_limit(limits: dict, code: str, members: list, population: dict) -> list | None:
    """Published totals keep their later years if nearly everyone lives in places with statistics of their own.

    In the EU, for example, only Cyprus has none after 2023: 0.3% of its people.
    """
    limit = limits.get(code)
    if not limit:
        return None
    own = set(" ".join(limit[1:]).split())
    people = {m: carried(population.get(m, {}), limit[0]) for m in members}
    if not all(people.values()) or sum(n for m, n in people.items() if m not in own) >= MAX_PROJECTED * sum(people.values()):
        return limit[:1]
    return None


def main() -> None:
    bundle = json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))
    limits, names = bundle["lastRecorded"], bundle["names"]
    groups = load_groups(names)
    ids = {g["id"] for g in groups}
    ages = json.loads((DATA / "group_ages.json").read_text(encoding="utf-8"))
    countries = set(names) - {WORLD}

    def world_bank(code: str) -> dict:
        return recorded_only(load_wb(code, countries), limits.get(code))

    population = world_bank("SP.POP.TOTL")
    birth_rate = world_bank("SP.DYN.CBRT.IN")
    births = {c: {y: rate * population[c][y] for y, rate in series.items() if y in population.get(c, {})}
              for c, series in birth_rate.items()}
    weights = {"population": population, "births": births}

    metrics, origin = {}, {}
    for key, (code, chart, how) in SOURCES.items():
        published = load_wb(code, ids) if code else {}
        entities = load_owid_entities(*chart) if chart else {}
        in_app = {iso3: {y: v * UNITS.get(key, 1) for y, v in decode(s).items()} for iso3, s in bundle["metrics"][key].items()}
        filled = set().union(*(places.get(key, {}) for places in bundle["filled"].values()))  # from the IMF or the UN
        by_country = {**world_bank(code), **{iso3: in_app[iso3] for iso3 in filled}} if code else in_app
        metrics[key], origin[key] = {}, {}
        for group in groups:
            gid, members = group["id"], group["members"].split()
            series = recorded_only({gid: published.get(gid, {})}, projection_limit(limits, code, members, population)).get(gid)
            source = "wb"
            if not series:
                entity = next((e for e in group.get("owid", []) if e in entities), None)
                series, source = entities.get(entity), "owid"
            if not series and how == "ages":
                first, *values = ages.get(gid, [0])
                series, source = {first + i: v for i, v in enumerate(values)}, "ages"
            if not series:
                series, source = combine(by_country, members, weights.get(how)), how
            if series:
                metrics[key][gid] = encode(series, STORE[key])
                origin[key][gid] = source
    codes = {key: code for key, (code, *_) in SOURCES.items() if code}
    out = {
        "groups": [{key: g[key] for key in ("id", "name", "alias", "owid", "members") if key in g} for g in groups],
        "codes": codes, "origin": origin, "metrics": metrics,
    }
    (DATA / "group_values.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    for key, series in metrics.items():
        ends = {gid: s[0] + len(s) - 2 for gid, s in series.items()}
        print(f"{key:10s} {len(series)} groups; calculated: {sorted(g for g, o in origin[key].items() if o in ('sum', 'population', 'births', 'ages'))}; "
              f"none: {sorted(ids - set(series))}; ending before 2023: {({g: y for g, y in ends.items() if y < 2023})}")


if __name__ == "__main__":
    main()
