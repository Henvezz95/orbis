"""Population figures for places that the World Bank or UN IGME leave out, such as Taiwan, in data/un.json.

They come from the UN's World Population Prospects: estimates only, no projections. Run by hand after
a new edition (see UN_EDITION in un_projections.py), then scripts/prepare_data.py.
"""
import csv
import gzip
import json
from collections import defaultdict
from datetime import date

from common import DATA, RAW, YEAR_MIN, fetch
from prepare_data import STORE, encode, round_sig
from prepare_group_ages import UN_AGES_FILE, UN_AGES_URL
from un_projections import COMPARED, CONTROL, LAST_ESTIMATE, UN_EDITION, UN_FILE, UN_URL

SOURCE = f"United Nations, World Population Prospects {UN_EDITION}, estimates only"

# The World Bank has no figures at all for these. For the 500 people of Vatican City only the
# population is used: the UN assumes a fertility rate of exactly 1 in every year.
NOT_IN_WORLD_BANK = ("TWN", "VAT")
POPULATION_ONLY = {"VAT"}

# UN IGME, the usual source of child mortality, leaves these out. In smaller places that it leaves out
# (Isle of Man, Guam...) the UN's figures come from a model and are not plausible, so they stay empty.
NOT_IN_IGME = ("TWN", "HKG", "MAC", "PRI")

# built-in indicator -> column, factor, places
BUILT_IN = {
    "population": ("TPopulation1July", 1000, NOT_IN_WORLD_BANK),
    "fertility": ("TFR", 1, NOT_IN_WORLD_BANK),
    "lifeexp": ("LEx", 1, NOT_IN_WORLD_BANK),
    "u5mr": ("Q5", 1, NOT_IN_IGME),
}
# World Bank code -> the same, for indicators that the browser downloads
OTHERS = {
    **{code: (column, factor, NOT_IN_WORLD_BANK) for code, (column, factor, _) in [*COMPARED.items(), CONTROL]},
    "SP.POP.GROW": ("PopGrowthRate", 1, NOT_IN_WORLD_BANK),
    "EN.POP.DNST": ("PopDensity", 1, NOT_IN_WORLD_BANK),
    "SP.DYN.IMRT.IN": ("IMR", 1, NOT_IN_IGME),
}
BUILT_IN_CODES = ("SP.POP.TOTL", "SP.DYN.TFRT.IN", "SP.DYN.LE00.IN")
AGE_GROUPS = {"SP.POP.0014.TO.ZS": (0, 14), "SP.POP.1564.TO.ZS": (15, 64), "SP.POP.65UP.TO.ZS": (65, 100)}


def rows(name: str, url: str, places: set):
    """The UN's rows for these places, in recorded years; downloads the file if needed."""
    path = RAW / name
    if not path.exists():
        path.write_bytes(fetch(url, lambda body: body.startswith(b"\x1f\x8b")))
    with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["ISO3_code"] in places and YEAR_MIN <= int(row["Time"]) <= LAST_ESTIMATE:
                yield row["ISO3_code"], int(row["Time"]), row


def main() -> None:
    values = defaultdict(lambda: defaultdict(dict))  # indicator -> place -> year -> value
    wanted = {**BUILT_IN, **{code: rule for code, rule in OTHERS.items() if code not in BUILT_IN_CODES}}
    for place, year, row in rows(UN_FILE, UN_URL, {*NOT_IN_WORLD_BANK, *NOT_IN_IGME}):
        for key, (column, factor, places) in wanted.items():
            if place in places and (place not in POPULATION_ONLY or key == "population"):
                values[key][place][year] = float(row[column]) * factor

    ages = defaultdict(lambda: [0.0] * 101)
    for place, year, row in rows(UN_AGES_FILE, UN_AGES_URL, set(NOT_IN_WORLD_BANK) - POPULATION_ONLY):
        ages[place, year][int(row["AgeGrpStart"])] += float(row["PopTotal"])
    for (place, year), people in ages.items():
        for code, (first, last) in AGE_GROUPS.items():
            values[code][place][year] = 100 * sum(people[first:last + 1]) / sum(people)

    out = {
        "meta": {"built": date.today().isoformat(), "source": SOURCE},
        "replaced": ["TWN"],  # child mortality from Gapminder stops in 2010: all the years are the UN's
        "built_in": {key: {place: encode(series, STORE[key]) for place, series in sorted(values.pop(key).items())} for key in BUILT_IN},
    }
    out["gaps"] = {code: {place: encode(series, lambda v: round_sig(v, 4)) for place, series in sorted(places.items())}
                   for code, places in sorted(values.items())}
    (DATA / "un.json").write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")
    for key, places in {**out["built_in"], **out["gaps"]}.items():
        print(f"{key:20s}", {place: f"{s[0]}-{s[0] + len(s) - 2}, last {s[-1]}" for place, s in places.items()})


if __name__ == "__main__":
    main()
