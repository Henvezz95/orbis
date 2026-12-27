"""Test the regional data as a whole, to be checked by hand: python scripts/audit_regions.py [test ...]

review_regions.py looks at one indicator at a time; this compares them with each other and with what is
known about real figures. Most of what it lists has a good reason (another definition, a small sample):
check it against a third source before adding it to "leave_out". The tests:
  sources      the same indicator from Eurostat and from the OECD, where the two disagree
  sums         figures that must add up or follow from each other, and do not
  together     two indicators that go together in most countries, but not in one of them
  one year     a whole country far from the years before and after, which agree with each other
  ruler        figures that change by the same step every year, as in projections and interpolations
  copies       regions of a country with the same figures in every year
  pandemic     countries where life expectancy did not fall between 2019 and 2021
  last digits  countries whose figures end in some digits too often, like numbers made up by hand
  first digits indicators whose first digits do not follow Benford's law, although their values range widely
"""
import itertools
import json
import math
import statistics
import sys
from collections import Counter, defaultdict

from common import DATA
from region_data import EUROSTAT, FOLDERS, OECD, load_list, unpack
from review_regions import ranks

CHI2_9 = 45  # nine degrees of freedom: chance alone goes beyond it about once in a million times
PPP = "oe_gdppc in PPP"
# These pairs measure the same thing under names of their own; "oecd" in the list of Eurostat gives the others.
SAME = {"eu_gdp": "oe_gdppc", "eu_gdp_pps": PPP, "eu_income": "oe_income", "eu_population": "oe_population",
        "eu_unemployment": "oe_unemployment", "eu_fertility": "oe_fertility", "eu_life": "oe_life",
        "eu_degree": "oe_degree", "eu_infant": "oe_infant", "eu_density": "oe_density"}


def between(total, one, other):
    """How far a figure for everybody is from the range of its two halves."""
    return max(0, min(one, other) - total, total - max(one, other))


SUMS = [  # what is checked, indicators, how far off they are, how much is due to rounding
    ("everybody is between women and men", ("oe_life", "oe_life_women", "oe_life_men"), between, 0.15),
    ("everybody is between women and men", ("eu_life", "eu_life_women", "eu_life_men"), between, 0.15),
    ("dependency follows from young and old", ("oe_dependency", "oe_elderly", "oe_young"),
     lambda all_, old, young: abs(all_ - 100 * old / (100 - old - young)), 0.6),
    ("participation follows from employment and unemployment", ("oe_participation", "oe_employment", "oe_unemployment"),
     lambda active, working, without: abs(active - working / (1 - without / 100)), 1.5),
    ("the gap between men and women fits both rates", ("oe_gender_gap", "oe_employment", "oe_employment_women"),
     lambda gap, all_, women: abs(all_ - women - gap / 2), 2.5),
    ("the sources of electricity make up all of it", ("oe_renewables", "oe_fossil", "oe_nuclear"),
     lambda *parts: abs(sum(parts) - 100), 15),
    ("the parts of the economy make up all of it", ("oe_gva_farming", "oe_gva_industry", "oe_gva_building",
                                                     "oe_gva_trade", "oe_gva_business", "oe_gva_public"),
     lambda *parts: max(sum(parts) - 100, 72 - sum(parts)), 0.5),
    ("factories are a part of industry", ("oe_gva_factories", "oe_gva_industry"), lambda part, all_: part - all_, 0.1),
    ("wind and sun are a part of renewables", ("oe_wind_solar", "oe_renewables"), lambda part, all_: part - all_, 0.6),
]


class Data:
    """Every indicator of both lists as {place: {year: value}}, and the country of each region."""

    def __init__(self):
        self.series, self.country, self.level = {}, {}, {}
        self.weather, self.shares = set(), set()
        for source, regions in ((EUROSTAT, "regions.json"), (OECD, "world_regions.json")):
            places = json.loads((DATA / regions).read_text(encoding="utf-8"))["regions"]
            self.country.update({code: region["country"] for code, region in places.items()})
            for item in load_list(source):
                stored = json.loads((FOLDERS[source] / f"{item['key']}.json").read_text(encoding="utf-8"))["series"]
                self.series[item["key"]] = {place: unpack(series) for place, series in stored.items()}
                self.level[item["key"]] = source
                if item.get("oecd"):
                    SAME.setdefault(item["key"], item["oecd"])
                if item.get("theme") == "environment":
                    self.weather.add(item["key"])  # and what depends on it, such as water power
                if item.get("limits", [None, None])[1] == 100:
                    self.shares.add(item["key"])
        factors = json.loads((DATA / "world_regions.json").read_text(encoding="utf-8"))["conversions"]["ppp"]
        factors = {country: unpack(series) for country, series in factors.items()}
        self.series[PPP] = {place: {year: value * factors[self.of(place)][year] for year, value in series.items()
                                    if year in factors[self.of(place)]}
                            for place, series in self.series["oe_gdppc"].items() if self.of(place) in factors}
        self.level[PPP] = OECD

    def of(self, place: str) -> str:
        return self.country.get(place, place)


def by_country(data: Data, rows: list) -> None:
    """Print rows of (place, year, how far off, text), the countries with the most first."""
    groups = defaultdict(list)
    for row in rows:
        groups[data.of(row[0])].append(row)
    for country, found in sorted(groups.items(), key=lambda group: -len(group[1])):
        place, year, _, text = max(found, key=lambda row: row[2])
        years = sorted({row[1] for row in found})
        print(f"    {country}: {len(found)} figures, {years[0]}–{years[-1]}; {place} in {year}: {text}")


def sources(data: Data) -> None:
    for ours, theirs in sorted(SAME.items()):
        if ours not in data.series or theirs not in data.series:
            continue
        a, b = data.series[ours], data.series[theirs]
        shared = [(place, year, a[place][year], b[place][year])
                  for place in a.keys() & b.keys() for year in a[place].keys() & b[place].keys()]
        ratios = defaultdict(list)
        for _, year, x, y in shared:
            if x > 0 and y > 0:
                ratios[year].append(y / x)
        if not ratios:
            continue
        usual = {year: statistics.median(values) for year, values in ratios.items()}  # units may differ
        spread = statistics.pstdev([value for series in b.values() for value in series.values()])
        rows = []
        for place, year, x, y in shared:
            expected = x * usual.get(year, 1)
            off = abs(y - expected)
            if off > 0.35 * spread and off > 0.12 * max(abs(y), abs(expected)):
                rows.append((place, year, off, f"{x:g} from Eurostat, {y:g} from the OECD"))
        print(f"{ours} and {theirs}: {len(shared)} shared figures, ratio {statistics.median(usual.values()):.3g}")
        by_country(data, rows)


def sums(data: Data) -> None:
    for name, keys, off, rounding in SUMS:
        rows = []
        for place, series in data.series[keys[0]].items():
            for year in series:
                values = [data.series[key].get(place, {}).get(year) for key in keys]
                if None not in values and (far := off(*values)) > rounding:
                    rows.append((place, year, far, ", ".join(f"{value:g}" for value in values)))
        print(f"{name} ({', '.join(keys)}): {len(rows)} do not")
        by_country(data, rows)


def rank_correlation(pairs: list) -> float:
    x, y = ranks([pair[0] for pair in pairs]), ranks([pair[1] for pair in pairs])
    n = len(pairs)
    return 1 - 6 * sum((a - b) ** 2 for a, b in zip(x, y)) / (n * (n * n - 1))


def together(data: Data, smallest: int = 8) -> None:
    for level in (EUROSTAT, OECD):
        recent = {key: {place: statistics.mean([series[year] for year in sorted(series)[-3:]])
                        for place, series in data.series[key].items() if place in data.country and series}
                  for key in data.series if data.level[key] == level}
        groups = defaultdict(list)
        for place in {place for values in recent.values() for place in values}:
            groups[data.of(place)].append(place)
        tried, against = Counter(), defaultdict(list)
        for one, other in itertools.combinations(sorted(recent), 2):
            found = {}
            for country, places in groups.items():
                pairs = [(recent[one][p], recent[other][p]) for p in places if p in recent[one] and p in recent[other]]
                varied = all(len(set(column)) >= 0.6 * len(pairs) for column in zip(*pairs))
                if len(pairs) >= max(smallest, 0.7 * len(places)) and varied:
                    found[country] = rank_correlation(pairs)
            if len(found) < 5:
                continue
            usual = statistics.median(found.values())
            sign = math.copysign(1, usual)
            if abs(usual) < 0.6 or sum(value * sign > 0.3 for value in found.values()) < 0.75 * len(found):
                continue
            for country, value in found.items():
                for key, partner in ((one, other), (other, one)):
                    tried[country, key] += 1
                    if value * sign < -0.1:
                        against[country, key].append(f"{partner} {value:+.2f}, elsewhere {usual:+.2f}")
        for (country, key), partners in sorted(against.items()):
            if tried[country, key] >= 3 and len(partners) >= 0.4 * tried[country, key]:
                print(f"{key} in {country}: against {len(partners)} of {tried[country, key]}: {'; '.join(partners[:3])}")


def decimals(values) -> int:
    return max((len(f"{value:.6f}".rstrip("0").split(".")[1]) for value in values), default=0)


def same_steps(series: dict) -> tuple:
    """(number of years, first, last) of the longest stretch with the same change every year."""
    years, best = sorted(series), (0, None, None)
    step = 10 ** -decimals(series.values())
    for start in range(len(years) - 1):
        change = series[years[start + 1]] - series[years[start]]
        end = start
        while (end + 1 < len(years) and years[end + 1] == years[end] + 1
               and abs(series[years[end + 1]] - series[years[end]] - change) <= 1.01 * step):
            end += 1
        if abs(change) > 6 * step and end - start > best[0]:
            best = (end - start, years[start], years[end])
    return best


def ruler(data: Data) -> None:
    for key, indicator in data.series.items():
        found, places = defaultdict(list), Counter(data.of(place) for place in indicator)
        for place, series in indicator.items():
            stretch = same_steps(series)
            if stretch[0] >= 5:
                found[data.of(place)].append((*stretch, place))
        for country, rows in found.items():
            if len(rows) >= max(3, places[country] / 2):
                years, first, last, place = max(rows)
                print(f"{key} in {country}: {len(rows)} of {places[country]} places, such as {place}: "
                      f"the same step for {years} years, {first}–{last}")


def one_year(data: Data) -> None:
    pandemic_or_crisis = {2009, 2020, 2021}
    for key, indicator in data.series.items():
        if key in data.weather:
            continue
        off, size, sway = defaultdict(lambda: defaultdict(list)), defaultdict(list), defaultdict(lambda: defaultdict(list))
        for place, series in indicator.items():
            country = data.of(place)
            for year, value in series.items():
                if year - 1 in series and year + 1 in series:
                    off[country][year].append(value - (series[year - 1] + series[year + 1]) / 2)
                    sway[country][year].append(series[year + 1] - series[year - 1])
                    size[country].append(abs(value))
        for country, years in off.items():
            most = max(len(values) for values in years.values())
            middle = {year: statistics.median(values) for year, values in years.items() if len(values) >= 0.6 * most}
            level = statistics.median(size[country])
            for year, value in middle.items():
                others = [abs(middle[other]) for other in middle if abs(other - year) > 1]
                if year in pandemic_or_crisis or len(others) < 4 or not level:
                    continue
                usual = max(statistics.median(others), 0.0015 * level)
                agree = sum(v * value > 0 for v in years[year]) / len(years[year])
                back = abs(statistics.median(sway[country][year])) < 0.6 * abs(value)
                if back and agree >= 0.9 and abs(value) > max(8 * usual, 1.5 * max(others), 0.015 * level):
                    print(f"{key} in {country} in {year}: {value:+.3g} in {len(years[year])} places, usually {usual:.2g}")


def copies(data: Data) -> None:
    for key, indicator in data.series.items():
        same = defaultdict(list)
        for place, series in indicator.items():
            if place in data.country and len(series) >= 3 and len(set(series.values())) > 2:
                same[data.of(place), tuple(sorted(series.items()))].append(place)
        for places in same.values():
            if len(places) > 1:
                print(f"{key}: {', '.join(places)}")


def pandemic(data: Data) -> None:
    for key in ("eu_life", "oe_life"):
        changes = defaultdict(list)
        for place, series in data.series[key].items():
            if 2019 in series and (2020 in series or 2021 in series):
                lowest = min(series[year] for year in (2020, 2021) if year in series)
                changes[data.of(place)].append(lowest - series[2019])
        usual = statistics.median(change for found in changes.values() for change in found)
        print(f"{key}: {usual:+.1f} years in the median place")
        for country, found in sorted(changes.items()):
            if statistics.median(found) >= 0:
                print(f"    {country}: {statistics.median(found):+.2f}")


def last_digits(data: Data) -> None:
    """The third digit of a measured figure can be anything. It is 0 if the source rounds."""
    tested = rounded = 0
    for key, indicator in data.series.items():
        digits, sizes = defaultdict(Counter), defaultdict(list)
        for place, series in indicator.items():
            before = None
            for year in sorted(series):
                value = abs(series[year])
                if value and value != before and place in data.country:
                    digits[data.of(place)][f"{value:.2e}"[3]] += 1
                    sizes[data.of(place)].append(value)
                before = value
        for country, count in digits.items():
            total = sum(count.values())
            if total < 120 or statistics.pstdev(sizes[country]) < 0.05 * statistics.mean(sizes[country]):
                continue  # few figures, or all so close to each other that the third digit is not free
            tested += 1
            chi2 = sum((count[digit] - total / 10) ** 2 / (total / 10) for digit in "0123456789")
            if chi2 > CHI2_9 and chi2 / total > 0.1:
                if count.most_common(1)[0][0] in "05":
                    rounded += 1
                    continue
                often = ", ".join(f"{digit} in {n / total:.0%}" for digit, n in count.most_common(2))
                print(f"{key} in {country}: {often} of {total} figures")
    print(f"{tested} groups of figures tested, {rounded} of them rounded by the source")


def first_digits(data: Data) -> None:
    benford = {str(digit): math.log10(1 + 1 / digit) for digit in range(1, 10)}
    for key, indicator in data.series.items():
        latest = [abs(series[max(series)]) for place, series in indicator.items() if place in data.country and series]
        latest = sorted(value for value in latest if value)
        if key in data.shares or len(latest) < 150 or latest[int(0.95 * len(latest))] < 100 * latest[int(0.05 * len(latest))]:
            continue  # the law holds only for values of very different size
        count = Counter(f"{value:e}"[0] for value in latest)
        off = statistics.mean(abs(count[digit] / len(latest) - share) for digit, share in benford.items())
        print(f"{'LOOK' if off > 0.03 else 'fine':6}{key}: {off:.1%} away on average, {len(latest)} regions")


TESTS = {"sources": sources, "sums": sums, "together": together, "one year": one_year, "ruler": ruler, "copies": copies,
         "pandemic": pandemic, "last digits": last_digits, "first digits": first_digits}

if __name__ == "__main__":
    if unknown := set(sys.argv[1:]) - set(TESTS):
        raise SystemExit(f"No such test: {', '.join(unknown)}. There are: {', '.join(TESTS)}")
    everything = Data()
    for name in sys.argv[1:] or TESTS:
        print(f"\n=== {name}")
        TESTS[name](everything)
