"""Work out how the World Bank's indicators can be combined for a group of countries.

Run by hand when the World Bank changes its list of indicators; rewrites data/group_rules.json.
The app uses the World Bank's own figure for a group (such as the EU) wherever there is one. For the
others (such as ASEAN) it combines the members: amounts are added up, and a share or an average is
weighted by its own denominator, so "% of GDP" by GDP. Each rule is tested on the groups the World
Bank does publish, in the years when all their members have data; rules that do not come close to
the published figures are dropped, and so are indicators that cannot be combined (Gini index, scores).
"""
import csv
import io
import json
import re
import statistics
import zipfile
from array import array
from collections import defaultdict

from common import DATA, RAW, fetch

BULK_URL = "https://databank.worldbank.org/data/download/WDI_CSV.zip"
FIRST_YEAR = 1990  # for the tests
MAX_ERROR = 0.025  # median difference from the published figures

# name -> [what it is called in the app, sum of products of indicators]; "-X" is 100 - X.
# The first four are built into the app and need no download.
FEMALE, MALE = "SP.POP.TOTL.FE.IN", "SP.POP.TOTL.MA.IN"
LABOR, FEMALE_SHARE = "SL.TLF.TOTL.IN", "SL.TLF.TOTL.FE.ZS"
WEIGHTS = {
    "population": ["population", [["SP.POP.TOTL"]]],
    "gdp": ["GDP", [["NY.GDP.MKTP.CD"]]],
    "gdp_ppp": ["GDP at PPP", [["NY.GDP.MKTP.PP.KD"]]],
    "gdp_real": ["real GDP", [["NY.GDP.MKTP.KD"]]],
    "gni": ["national income", [["NY.GNP.MKTP.CD"]]],
    "female": ["female population", [[FEMALE]]],
    "male": ["male population", [[MALE]]],
    "births": ["births", [["SP.DYN.CBRT.IN", "SP.POP.TOTL"]]],
    "urban": ["urban population", [["SP.URB.TOTL"]]],
    "rural": ["rural population", [["SP.RUR.TOTL"]]],
    "children": ["number of children", [["SP.POP.0014.TO"]]],
    "girls": ["number of girls", [["SP.POP.0014.FE.IN"]]],
    "boys": ["number of boys", [["SP.POP.0014.MA.IN"]]],
    "teenagers": ["population aged 10–19", [[FEMALE, "SP.POP.1014.FE.5Y"], [FEMALE, "SP.POP.1519.FE.5Y"],
                                            [MALE, "SP.POP.1014.MA.5Y"], [MALE, "SP.POP.1519.MA.5Y"]]],
    "teenage_girls": ["girls aged 10–19", [[FEMALE, "SP.POP.1014.FE.5Y"], [FEMALE, "SP.POP.1519.FE.5Y"]]],
    "teenage_boys": ["boys aged 10–19", [[MALE, "SP.POP.1014.MA.5Y"], [MALE, "SP.POP.1519.MA.5Y"]]],
    "women_15_19": ["women aged 15–19", [[FEMALE, "SP.POP.1519.FE.5Y"]]],
    "youth": ["population aged 15–24", [[FEMALE, "SP.POP.1519.FE.5Y"], [FEMALE, "SP.POP.2024.FE.5Y"],
                                        [MALE, "SP.POP.1519.MA.5Y"], [MALE, "SP.POP.2024.MA.5Y"]]],
    "young_women": ["women aged 15–24", [[FEMALE, "SP.POP.1519.FE.5Y"], [FEMALE, "SP.POP.2024.FE.5Y"]]],
    "young_men": ["men aged 15–24", [[MALE, "SP.POP.1519.MA.5Y"], [MALE, "SP.POP.2024.MA.5Y"]]],
    "adults": ["population aged 15+", [["SP.POP.TOTL", "-SP.POP.0014.TO.ZS"]]],
    "women": ["women aged 15+", [[FEMALE, "-SP.POP.0014.FE.ZS"]]],
    "men": ["men aged 15+", [[MALE, "-SP.POP.0014.MA.ZS"]]],
    "working_age": ["working-age population", [["SP.POP.1564.TO"]]],
    "working_age_women": ["women of working age", [["SP.POP.1564.FE.IN"]]],
    "working_age_men": ["men of working age", [["SP.POP.1564.MA.IN"]]],
    "labor": ["labor force", [[LABOR]]],
    "labor_women": ["women in the labor force", [[LABOR, FEMALE_SHARE]]],
    "labor_men": ["men in the labor force", [[LABOR, "-" + FEMALE_SHARE]]],
    "employed": ["employment", [[LABOR, "-SL.UEM.TOTL.ZS"]]],
    "employed_women": ["employment of women", [[LABOR, FEMALE_SHARE, "-SL.UEM.TOTL.FE.ZS"]]],
    "employed_men": ["employment of men", [[LABOR, "-" + FEMALE_SHARE, "-SL.UEM.TOTL.MA.ZS"]]],
    "land": ["land area", [["AG.LND.TOTL.K2"]]],
    "energy": ["energy use", [["EG.USE.PCAP.KG.OE", "SP.POP.TOTL"]]],
    "water": ["water use", [["ER.H2O.FWTL.K3"]]],
    "exports": ["goods exports", [["TX.VAL.MRCH.CD.WT"]]],
    "imports": ["goods imports", [["TM.VAL.MRCH.CD.WT"]]],
    "all_exports": ["exports", [["BX.GSR.TOTL.CD"]]],
    "service_exports": ["service exports", [["BX.GSR.NFSV.CD"]]],
    "service_imports": ["service imports", [["BM.GSR.NFSV.CD"]]],
    "external_debt": ["external debt", [["DT.DOD.DECT.CD"]]],
    # Only for charts of Our World in Data; tested once on its EU, G7, ASEAN and OECD (within 1%)
    "electricity": ["electricity generated", [["owid:per-capita-electricity-generation", "SP.POP.TOTL"]]],
    "primary_energy": ["energy use", [["owid:primary-energy-cons"]]],
}

# What a share or an average refers to, from the indicator's name; [everyone, women, men] where they differ
DENOMINATORS = [
    (r"women ages 15-19", "women_15_19"),
    (r"% of (total |female |male )?working-age pop", ["working_age", "working_age_women", "working_age_men"]),
    (r"% (of )?gdp\b(?! per capita)", "gdp"),
    (r"% of gni", "gni"),
    (r"% of (total )?merchandise exports", "exports"),
    (r"% of (total )?merchandise imports", "imports"),
    (r"% of service exports", "service_exports"),
    (r"% of service imports", "service_imports"),
    (r"% of exports of goods, services and primary", "all_exports"),
    (r"% of total external debt", "external_debt"),
    (r"% of total freshwater|gdp per cubic meter", "water"),
    (r"ages 15-24", ["youth", "young_women", "young_men"]),
    (r"% of (total |female |male )?labor force\b(?! (ages|with))", ["labor", "labor_women", "labor_men"]),
    (r"% of (total )?(female |male )?employment", ["employed", "employed_women", "employed_men"]),
    (r"live births|% of births|births attended|one-year-old|ages 12-23 months|children under [56]|children ages 6-59|newborns", "births"),
    (r"% of urban pop", "urban"),
    (r"% of rural pop", "rural"),
    (r"% of (total )?land area|sq\. km of land area", "land"),
    (r"% of (total )?energy use|per kg of oil|fossil fuel energy|combustible renew", "energy"),
    (r"per 2021 ppp|ppp gdp|\$1,000 gdp", "gdp_ppp"),
    (r"per constant 2015 us\$ of gdp", "gdp_real"),
    (r"per 1,000 (fe)?male adults|15\+|% of (females|males|people|women|population) ages 15|% of (female |male )?adults|age 15 and above", ["adults", "women", "men"]),
    (r"enrollment, primary|primary completion|primary school age", ["children", "girls", "boys"]),
    (r"enrollment, preprimary", ["children", "girls", "boys"]),
    (r"enrollment, secondary|lower secondary (completion|school age)", ["teenagers", "teenage_girls", "teenage_boys"]),
    (r"enrollment, tertiary", ["youth", "young_women", "young_men"]),
    (r"% of female population|per 100,000 female", "female"),
    (r"% of male population|per 100,000 male", "male"),
    (r"% of (total )?population|per capita|per person\b|per (1,000|100,000|100|million) (people|population)|population exposed", "population"),
]
# Names that do not say it
SPECIAL = {
    "SP.DYN.TFRT.IN": "population", "SP.DYN.LE00.IN": "population", "SP.DYN.LE00.FE.IN": "female", "SP.DYN.LE00.MA.IN": "male",
    "SP.DYN.TO65.FE.ZS": "female", "SP.DYN.TO65.MA.ZS": "male", "SP.POP.BRTH.MF": "births", "SP.REG.BRTH.ZS": "births",
    "SL.TLF.TOTL.FE.ZS": "labor", "SL.GDP.PCAP.EM.KD": "employed", "SI.POV.GAPS": "population", "SI.POV.LMIC.GP": "population",
    "SI.POV.UMIC.GP": "population", "EN.ATM.PM25.MC.M3": "population", "SH.STA.DIAB.ZS": "population",
    "SE.PRM.PRIV.ZS": None, "SE.SEC.PRIV.ZS": None, "SE.SEC.AGES": None,
}
GROWTH_OF = {"SP.POP.GROW": "SP.POP.TOTL", "SP.URB.GROW": "SP.URB.TOTL"}
COUNTS = {"AG.LND.ARBL.HA", "IS.RRS.TOTL.KM", "SH.HIV.0014", "SH.HIV.INCD.14", "SH.HIV.INCD.TL", "SH.HIV.INCD", "SH.HIV.INCD.YG",
          "EN.URB.MCTY", "IC.BUS.NREG"}
NOT_COMBINED = re.compile(  # local currencies, indices, species living in several countries, parts of a whole not measured
    r"lcu|local currency|gender parity|to male|quintile|per student|grade [15]|teacher|population at risk|with hiv|"
    r"annualized average|index|threatened|with (advanced|basic|intermediate) education \(% of (total |fe)?male|poorer adult")


def read_bulk() -> tuple:
    """{code: {place: values from FIRST_YEAR}}, {code: how the World Bank says it combines them}."""
    path = RAW / "WDI_CSV.zip"
    if not path.exists():
        path.write_bytes(fetch(BULK_URL, lambda body: body.startswith(b"PK")))
    values, methods = defaultdict(dict), {}
    with zipfile.ZipFile(path) as bulk:
        with bulk.open("WDISeries.csv") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                methods[row["Series Code"]] = " ".join((row["Aggregation method"] or "").split())
        with bulk.open("WDICSV.csv") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                years = [y for y in row if y and y.isdigit() and int(y) >= FIRST_YEAR]
                values[row["Indicator Code"]][row["Country Code"]] = array("d", [float(row[y] or "nan") for y in years])
    return values, methods


def weight_of(name: str) -> str | None:
    text = name.lower()
    if NOT_COMBINED.search(text):
        return None
    women = bool(re.search(r"female|women|girls", text))
    men = not women and bool(re.search(r"\bmales?\b|\bmen\b|\bboys", text))
    for pattern, weight in DENOMINATORS:
        if re.search(pattern, text):
            return weight if isinstance(weight, str) else weight[1 if women else 2 if men else 0]
    return None


def natural_rule(code: str, name: str, method: str, codes: dict, methods: dict) -> str | None:
    """sum, median, average, growth:<indicator> or the name of a weight."""
    growth = GROWTH_OF.get(code) or (code[:-3] if code.endswith(".ZG") else None)
    if NOT_COMBINED.search(name.lower()) or code.startswith("PA."):
        return None
    if growth in codes and natural_rule(growth, codes[growth], methods.get(growth, ""), codes, methods) in ("sum", "population"):
        return f"growth:{growth}"
    if code in SPECIAL:
        return SPECIAL[code]
    is_ratio = re.search(r" per (capita|worker|person)|%", name)
    if code in COUNTS or (not is_ratio and method.startswith(("Sum", "Gap-filled"))):
        return "sum"
    if not is_ratio and not method and re.search(r"US\$\)|USD\)", name):
        return "sum"
    if method.startswith("Median"):
        return "median"
    if method.startswith("Unweighted"):
        return "average"
    return weight_of(name)


class Tester:
    def __init__(self, values: dict, groups: dict):
        self.values, self.groups, self.weights = values, groups, {}

    def weight(self, name: str, place: str):
        """The weights of a place, year by year."""
        if (name, place) not in self.weights:
            total = None
            for product in WEIGHTS[name][1]:
                term = None
                for factor in product:
                    series = self.values[factor.lstrip("-")].get(place)
                    if series is None:
                        return None
                    series = [100 - v for v in series] if factor.startswith("-") else series
                    term = [a * b for a, b in zip(term, series)] if term else list(series)
                total = [a + b for a, b in zip(total, term)] if total else term
            self.weights[name, place] = total
        return self.weights[name, place]

    def combine(self, code: str, rule: str, members: list) -> list:
        """One value a year, None unless all members have data."""
        series = [self.values[code].get(place) for place in members]
        weights = [self.weight(rule, place) for place in members] if rule in WEIGHTS else None
        if None in series or (weights and None in weights):
            return []
        out = []
        for i in range(len(series[0])):
            row = [s[i] for s in series]
            total = sum(row)
            if weights:
                shares = [w[i] for w in weights]
                total = sum(v * w for v, w in zip(row, shares)) / (sum(shares) or float("nan"))
            elif rule == "median":
                total = statistics.median(row) if total == total else total
            elif rule == "average":
                total /= len(row)
            out.append(total if total == total else None)  # nan is not equal to itself
        return out

    def error(self, code: str, rule: str) -> float | None:
        """Median difference from the published figures, or None if there is nothing to compare."""
        differences, published = [], []
        for group, members in self.groups.items():
            target = self.values[code].get(group)
            if target is None:
                continue
            if rule.startswith("growth:"):
                base = rule.split(":")[1]
                level = self.combine(base, "population" if ".PC" in base else "sum", members)
                result = [None] + [(b / a - 1) * 100 if a and b else None for a, b in zip(level, level[1:])]
            else:
                result = self.combine(code, rule, members)
            pairs = [(t, r) for t, r in zip(target, result) if t == t and r is not None]
            differences += [abs(t - r) for t, r in pairs]
            published += [abs(t) for t, _ in pairs]
        if len(differences) < 4:
            return None
        typical = statistics.median(published) or 1
        return statistics.median(d / max(p, typical / 10) for d, p in zip(differences, published))


def main() -> None:
    values, methods = read_bulk()
    groups = {g["id"]: g["members"].split() for g in json.loads((DATA / "groups.json").read_text(encoding="utf-8"))
              if g.get("source") == "World Bank" and "members" in g}
    tester = Tester(values, groups)
    names = {code: name for code, name, _ in json.loads((DATA / "indicators.json").read_text(encoding="utf-8"))["wdi"]["list"]}
    rules, dropped, untested = defaultdict(list), [], 0
    for code, name in names.items():
        rule = natural_rule(code, name, methods.get(code, ""), names, methods)
        if not rule or code not in values:
            continue
        error = tester.error(code, rule)
        # A sum is right by definition; the World Bank adds estimates for missing countries
        limit = {"sum": 9, "median": 0.05}.get(rule, 0.06 if rule.startswith("growth:") else MAX_ERROR)
        if error is not None and error > limit:
            dropped.append(f"{code} ({rule}, {error:.1%}): {name[:70]}")
            continue
        untested += error is None
        rules[rule].append(code)
    growth = {code: rule.split(":")[1] for rule, codes in rules.items() if rule.startswith("growth:") for code in codes}
    used = {rule: sorted(codes) for rule, codes in sorted(rules.items()) if not rule.startswith("growth:")}
    out = {"weights": WEIGHTS, "rules": used, "growth": growth}
    (DATA / "group_rules.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("\n".join(dropped))
    total = sum(map(len, used.values())) + len(growth)
    print(f"{total} of {len(names)} indicators can be combined ({untested} of them could not be tested); {len(dropped)} rules dropped")
    print({rule: len(codes) for rule, codes in used.items()})


if __name__ == "__main__":
    main()
