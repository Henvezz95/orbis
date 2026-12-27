"""Look for errors in the regional data, to be checked by hand: python scripts/review_regions.py [indicator ...]

What is wrong goes to "leave_out" in the list of indicators, with the reason. It looks for:
  spike      one year far from the years around it, which agree with each other
  jump       most regions of a country change at once, much more than in other years
  copied     most regions of a country keep exactly the same value for several years
  outside    a national figure that is not between those of the country's regions (rates and averages only)
  far away   a country whose regions are all far from those of the other countries
"""
import itertools
import json
import statistics
import sys
from collections import defaultdict

from common import DATA
from region_data import EUROSTAT, FOLDERS, OECD, load_list, unpack

ADDED_UP = {"eu_population", "oe_population", "oe_gdp"}  # totals: a country has more than its regions


def spikes(series: dict, usual: float) -> list:
    years = sorted(series)
    found = []
    for a, b, c in zip(years, years[1:], years[2:]):
        if c - a > 4:
            continue
        away = min(abs(series[b] - series[a]), abs(series[b] - series[c]))
        same_side = (series[b] - series[a]) * (series[b] - series[c]) > 0
        if same_side and away > 8 * usual and abs(series[a] - series[c]) < away / 3:
            found.append((away / usual, b, [series[y] for y in (a, b, c)]))
    return found


def review(entry: dict, values: dict, country_of: dict) -> list:
    regions = {place: series for place, series in values.items() if place in country_of}
    members = defaultdict(list)
    for place in regions:
        members[country_of[place]].append(place)
    changes = [abs(series[b] - series[a]) for series in regions.values() for a, b in itertools.pairwise(sorted(series))]
    usual = statistics.median(changes) or statistics.mean(changes) or 1e-9
    spread = statistics.pstdev([series[max(series)] for series in regions.values()])
    found = []

    peaks = sorted(((size, place, year, near) for place, series in values.items() for size, year, near in spikes(series, max(usual, spread / 15))), reverse=True)
    for _, place, year, near in peaks[:12]:
        found.append(f"spike     {place} {year}: {' '.join(f'{v:.4g}' for v in near)}")

    for country, places in sorted(members.items()):
        steps = defaultdict(list)
        for place in places:
            for year, value in regions[place].items():
                if year - 1 in regions[place]:
                    steps[year].append(value - regions[place][year - 1])
        middle = {year: statistics.median(step) for year, step in steps.items() if len(step) >= max(1, len(places) / 2)}
        if len(middle) > 4 and len(places) > 1:
            normal = statistics.median(abs(step) for step in middle.values())
            for year, step in middle.items():
                together = sum((s > 0) == (step > 0) for s in steps[year]) / len(steps[year])
                before = [abs(regions[p][year - 1]) for p in places if year - 1 in regions[p] and year in regions[p]]
                size = max(statistics.median(before), spread / 10)  # small figures can double by chance
                if abs(step) > 6 * normal and together > 0.85 and (abs(step) > spread / 1.5 or abs(step) > size / 3):
                    found.append(f"jump      {country} {year}: {step:+.4g} in most of {len(steps[year])} regions, usually {normal:.3g}")
        still = [year for year, step in steps.items() if len(step) >= 3 and sum(s == 0 for s in step) > 0.8 * len(step)
                 and any(regions[p].get(year) for p in places)]
        if still:
            found.append(f"copied    {country}: the same as the year before in {sorted(still)}")
        if entry["key"] not in ADDED_UP and country in values and len(places) > 2:
            odd = []
            for year, total in values[country].items():
                own = [regions[p][year] for p in places if year in regions[p]]
                if len(own) > 0.9 * len(places) and not min(own) * (0.98 if min(own) > 0 else 1.02) <= total <= max(own) * (1.02 if max(own) > 0 else 0.98):
                    odd.append((year, total, min(own), max(own)))
            if odd:
                found.append(f"outside   {country}: {len(odd)} years, e.g. {odd[-1][0]}: {odd[-1][1]:.4g}, regions {odd[-1][2]:.4g} to {odd[-1][3]:.4g}")

    middles = {country: statistics.median(regions[p][max(regions[p])] for p in places) for country, places in members.items()}
    if len(middles) > 8:
        centre = statistics.median(middles.values())
        width = statistics.median(abs(m - centre) for m in middles.values()) or 1e-9
        for country, m in sorted(middles.items(), key=lambda item: -abs(item[1] - centre)):
            if abs(m - centre) > 8 * width:
                found.append(f"far away  {country}: {m:.4g}, usually {centre:.4g}")
    return found


def main() -> None:
    wanted = set(sys.argv[1:])
    for name, file in ((EUROSTAT, "regions.json"), (OECD, "world_regions.json")):
        regions = json.loads((DATA / file).read_text(encoding="utf-8"))["regions"]
        country_of = {code: region["country"] for code, region in regions.items()}
        for entry in load_list(name):
            path = FOLDERS[name] / f"{entry['key']}.json"
            if (wanted and entry["key"] not in wanted) or not path.exists():
                continue
            values = {place: unpack(s) for place, s in json.loads(path.read_text(encoding="utf-8"))["series"].items()}
            print(f"\n{entry['key']}")
            for line in review(entry, values, country_of):
                print(f"  {line}")


if __name__ == "__main__":
    main()
