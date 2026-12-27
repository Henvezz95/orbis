// =========================================================================
// INDICATORS FOR REGIONS — the main ones, with colours and scales chosen by hand: same fields as in 03_metrics.js.
//     All the others are lines in data/eurostat_indicators.json (keys starting with "eu_") and
//     data/oecd_indicators.json ("oe_"), and are drawn like those of the catalogue (inferDisplay in 24).
//     The definitions behind the "i" of both kinds are in those two lists.
//     Two or three come with the map (scripts/build.py), the others when chosen.
// =========================================================================
const fmtWhole = d3.format(",.0f");
const fmtEuro = v => `€${fmtWhole(v)}`;
const fmtOne = v => v.toFixed(1);
const fmtPct = v => `${v.toFixed(1)}%`;
const LIN_LOG = [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }];
const AUTO_ZERO = [{ id: "auto", label: "Auto" }, { id: "lin", label: "From 0" }];
const percentMetric = { fmt: fmtPct, fmtAxis: v => `${fmtTrim(v)}%`, chartModes: AUTO_ZERO, minSpan: 4, deltaDigits: 1, deltaUnit: " pts" };

const LIFE_CHART = { fmt: fmtOne, fmtAxis: fmtTrim, chartModes: AUTO_ZERO, minSpan: 5, deltaDigits: 1, deltaUnit: " yrs" };
const FERTILITY_CHART = { fmt: v => v.toFixed(2), fmtAxis: fmtTrim, refLines: [{ value: 2.1, label: "2.1 repl." }], chartModes: AUTO_ZERO, minSpan: 0.6 };
const fmtDensity = v => (v < 100 ? v.toFixed(1) : fmtWhole(v));

const EUROPE_METRICS = [
  {
    key: "eu_gdp", theme: "economy", tab: "GDP/capita €", label: "GDP per capita", short: "GDP €",
    unit: "current € (nominal)", unitShort: "€ per person",
    color: { type: "log", domain: [6e3, 9e4], interpolator: d3.interpolateYlGn, t0: 0.08 },
    legendTicks: [1e4, 2e4, 4e4, 8e4],
    fmt: fmtEuro, fmtShort: v => fmtCompact(v, "€"), fmtAxis: v => fmtCompactAxis(v, "€"),
    chartModes: LIN_LOG, goodDir: "up"
  },
  {
    key: "eu_gdp_pps", theme: "economy", tab: "GDP/capita PPS", label: "GDP per capita at purchasing power", short: "GDP PPS",
    unit: "purchasing power standards: adjusted for price levels, not for inflation", unitShort: "PPS per person",
    color: { type: "log", domain: [1.1e4, 8e4], interpolator: d3.interpolateYlGn, t0: 0.08 },
    legendTicks: [1.5e4, 3e4, 6e4],
    fmt: fmtWhole, fmtShort: v => fmtCompact(v), fmtAxis: v => fmtCompactAxis(v),
    chartModes: LIN_LOG, goodDir: "up"
  },
  {
    key: "eu_income", theme: "work", tab: "Income", label: "Disposable household income", short: "INCOME",
    unit: "PPS per person, after taxes and benefits (not adjusted for inflation)", unitShort: "PPS per person",
    color: { type: "linear", domain: [8e3, 3e4], interpolator: d3.interpolateGreens, t0: 0.1 },
    legendTicks: [1e4, 1.5e4, 2e4, 2.5e4, 3e4],
    fmt: fmtWhole, fmtShort: v => fmtCompact(v), fmtAxis: v => fmtCompactAxis(v),
    chartModes: LIN_LOG, goodDir: "up", deltaDigits: 0
  },
  {
    key: "eu_unemployment", theme: "work", tab: "Unemployment", label: "Unemployment rate", short: "UNEMPL",
    unit: "% of the labour force aged 15–74", unitShort: "% of labour force",
    color: { type: "linear", domain: [2, 18], interpolator: d3.interpolateOrRd, t0: 0.08 },
    legendTicks: [2, 6, 10, 14, 18], ...percentMetric, goodDir: "down"
  },
  {
    key: "eu_poverty", theme: "work", tab: "Poverty risk", label: "At risk of poverty or social exclusion", short: "POVERTY",
    unit: "% of the population (AROPE definition)", unitShort: "% of population",
    color: { type: "linear", domain: [8, 45], interpolator: d3.interpolateRdPu, t0: 0.08 },
    legendTicks: [10, 20, 30, 40], ...percentMetric, goodDir: "down"
  },
  {
    key: "eu_degree", theme: "education", tab: "Degrees", label: "People with a tertiary education", short: "DEGREE",
    unit: "% of people aged 25–64", unitShort: "% aged 25–64",
    color: { type: "linear", domain: [12, 60], interpolator: d3.interpolatePuBu, t0: 0.08 },
    legendTicks: [15, 30, 45, 60], ...percentMetric, goodDir: "up"
  },
  {
    key: "eu_rd", theme: "education", tab: "R&D", label: "Research and development spending", short: "R&D",
    unit: "% of regional GDP", unitShort: "% of GDP",
    color: { type: "linear", domain: [0.1, 4.5], interpolator: d3.interpolatePuBuGn, t0: 0.08 },
    legendTicks: [1, 2, 3, 4], ...percentMetric,
    fmt: v => `${v.toFixed(2)}%`, minSpan: 1, deltaDigits: 2, goodDir: "up"
  },
  {
    key: "eu_fertility", theme: "population", tab: "Fertility", label: "Fertility rate", short: "TFR",
    unit: "children per woman (total fertility rate)", unitShort: "children / woman",
    color: { type: "linear", domain: [0.9, 2.2], interpolator: d3.interpolateYlOrRd, t0: 0 },
    legendTicks: [1, 1.4, 1.8, 2.1], ...FERTILITY_CHART, goodDir: "up"
  },
  {
    key: "eu_life", theme: "health", tab: "Life exp.", label: "Life expectancy", short: "LIFE",
    unit: "years, at birth", unitShort: "years at birth",
    color: { type: "linear", domain: [72, 85], interpolator: d3.interpolateYlGnBu, t0: 0.08 },
    legendTicks: [72, 76, 80, 84], ...LIFE_CHART, goodDir: "up"
  },
  {
    key: "eu_age", theme: "population", tab: "Median age", label: "Median age", short: "AGE",
    unit: "years", unitShort: "years",
    color: { type: "linear", domain: [32, 52], interpolator: d3.interpolateBlues, t0: 0.08 },
    legendTicks: [35, 40, 45, 50], ...LIFE_CHART, goodDir: null
  },
  {
    key: "eu_population", theme: "population", tab: "Population", label: "Population", short: "POP",
    unit: "total population", unitShort: "people",
    color: { type: "log", domain: [2e5, 1.5e7], interpolator: d3.interpolatePurples, t0: 0.12 },
    legendTicks: [2e5, 1e6, 5e6, 1.5e7],
    fmt: v => fmtCompact(v), fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  },
  {
    key: "eu_density", theme: "population", tab: "Density", label: "Population density", short: "DENSITY",
    unit: "people per km²", unitShort: "people / km²",
    color: { type: "log", domain: [10, 2000], interpolator: d3.interpolatePurples, t0: 0.1 },
    legendTicks: [10, 50, 200, 1000],
    fmt: fmtDensity, fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  },
  {
    key: "eu_tourism", theme: "economy", tab: "Tourism", label: "Tourist nights per resident", short: "TOURISM", scale: 1e-3,
    unit: "nights in hotels, campsites and other lodging per resident, per year", unitShort: "nights / resident",
    color: { type: "log", domain: [1, 40], interpolator: d3.interpolateYlOrBr, t0: 0.08 },
    legendTicks: [1, 3, 10, 30],
    fmt: fmtOne, fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  }
];

// GDP follows the same Nominal / Real / PPP switch as for countries
const oecdGdp = (key, colour, scale, [low, high], ticks) => {
  const variant = (id, unit, unitShort, stretch = 1) => ({
    dataKey: id === "nominal" ? key : `${key}_${id}`, scale, wbCode: null, unit, unitShort,
    color: { type: "log", domain: [low * stretch, high * Math.sqrt(stretch)], interpolator: colour, t0: 0.08 }, legendTicks: ticks
  });
  return {
    nominal: variant("nominal", "current US$ (nominal, market exchange rates)", "current US$"),
    real: variant("real", "constant 2020 US$ at purchasing power parity (inflation-adjusted)", "PPP 2020 US$", 2.5),
    ppp: variant("ppp", "PPP, current US$ (adjusted for price levels, not for inflation)", "PPP US$", 2.5)
  };
};
const fmtDollars = { fmtShort: v => fmtCompact(v, "$"), fmtAxis: v => fmtCompactAxis(v, "$"), chartModes: LIN_LOG };

const WORLD_REGION_METRICS = [
  {
    key: "oe_gdp", theme: "economy", tab: "GDP", label: "GDP", short: "GDP",
    variants: oecdGdp("oe_gdp", d3.interpolateGreens, 1e6, [2e9, 1.2e12], [1e10, 1e11, 1e12]),
    fmt: v => fmtCompact(v, "$"), ...fmtDollars, goodDir: null
  },
  {
    key: "oe_gdppc", theme: "economy", tab: "GDP/capita", label: "GDP per capita", short: "GDP/CAP",
    variants: oecdGdp("oe_gdppc", d3.interpolateYlGn, 1, [2000, 1e5], [5000, 2e4, 8e4]),
    fmt: fmtUsd, ...fmtDollars, goodDir: "up"
  },
  {
    key: "oe_fertility", theme: "population", tab: "Fertility", label: "Fertility rate", short: "TFR",
    unit: "children per woman (total fertility rate)", unitShort: "children / woman",
    color: { type: "linear", domain: [1, 2.8], interpolator: d3.interpolateYlOrRd, t0: 0 },
    legendTicks: [1, 1.6, 2.1, 2.8], ...FERTILITY_CHART, goodDir: "up"
  },
  {
    key: "oe_life", theme: "health", tab: "Life exp.", label: "Life expectancy", short: "LIFE",
    unit: "years, at birth", unitShort: "years at birth",
    color: { type: "linear", domain: [65, 85], interpolator: d3.interpolateYlGnBu, t0: 0.08 },
    legendTicks: [65, 70, 75, 80, 85], ...LIFE_CHART, goodDir: "up"
  },
  {
    key: "oe_population", theme: "population", tab: "Population", label: "Population", short: "POP", scale: 1e3,
    unit: "total population", unitShort: "people",
    color: { type: "log", domain: [1e5, 6e7], interpolator: d3.interpolatePurples, t0: 0.12 },
    legendTicks: [1e5, 1e6, 1e7, 5e7],
    fmt: v => fmtCompact(v), fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  },
  {
    key: "oe_unemployment", theme: "work", tab: "Unemployment", label: "Unemployment rate", short: "UNEMPL",
    unit: "% of the labour force aged 15 and over", unitShort: "% of labour force",
    color: { type: "linear", domain: [2, 18], interpolator: d3.interpolateOrRd, t0: 0.08 },
    legendTicks: [2, 6, 10, 14, 18], ...percentMetric, goodDir: "down"
  },
  {
    key: "oe_degree", theme: "education", tab: "Degrees", label: "People with a tertiary education", short: "DEGREE",
    unit: "% of people aged 25–64", unitShort: "% aged 25–64",
    color: { type: "linear", domain: [12, 62], interpolator: d3.interpolatePuBu, t0: 0.08 },
    legendTicks: [15, 30, 45, 60], ...percentMetric, goodDir: "up"
  },
  {
    key: "oe_homicides", theme: "society", tab: "Homicides", label: "Homicide rate", short: "HOMICIDE", cmpShort: "HOMIC.",
    unit: "homicides per 100,000 people", unitShort: "per 100,000",
    color: { type: "log", domain: [0.4, 45], interpolator: d3.interpolateRdPu, t0: 0.08 },
    legendTicks: [0.5, 2, 8, 32],
    fmt: fmtOne, fmtAxis: fmtTrim, chartModes: LIN_LOG, deltaDigits: 1, goodDir: "down"
  },
  {
    key: "oe_ghg", theme: "environment", tab: "Emissions/capita", label: "Greenhouse gas emissions per person", short: "GHG",
    unit: "tonnes of CO₂ equivalent per person, produced in the region", unitShort: "t CO₂e / person",
    color: { type: "log", domain: [1.2, 50], interpolator: d3.interpolateYlOrBr, t0: 0.05 },
    legendTicks: [2, 5, 15, 45],
    fmt: fmtOne, fmtAxis: fmtTrim, chartModes: LIN_LOG, deltaDigits: 1, goodDir: "down"
  },
  {
    key: "oe_income", theme: "work", tab: "Income", label: "Disposable household income", short: "INCOME",
    unit: "PPP US$ per person, after taxes and benefits (not adjusted for inflation)", unitShort: "PPP US$ per person",
    color: { type: "log", domain: [3500, 7e4], interpolator: d3.interpolateGreens, t0: 0.1 },
    legendTicks: [5e3, 1.5e4, 5e4],
    fmt: fmtUsd, ...fmtDollars, goodDir: "up", deltaDigits: 0
  },
  {
    key: "oe_density", theme: "population", tab: "Density", label: "Population density", short: "DENSITY",
    unit: "people per km²", unitShort: "people / km²",
    color: { type: "log", domain: [1, 3000], interpolator: d3.interpolatePurples, t0: 0.08 },
    legendTicks: [1, 10, 100, 1000],
    fmt: v => (v < 10 ? v.toPrecision(2) : fmtDensity(v)), fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  },
  {
    key: "oe_elderly", theme: "population", tab: "Over 65", label: "People aged 65 and over", short: "65+",
    unit: "% of the population", unitShort: "% of population",
    color: { type: "linear", domain: [4, 28], interpolator: d3.interpolateBlues, t0: 0.08 },
    legendTicks: [5, 10, 15, 20, 25], ...percentMetric, goodDir: null
  },
  {
    key: "oe_infant", theme: "health", tab: "Infant mortality", label: "Infant mortality", short: "INFANT",
    unit: "deaths before age 1 per 1,000 live births", unitShort: "per 1,000 births",
    color: { type: "log", domain: [1.5, 45], interpolator: d3.interpolateRdPu, t0: 0.08 },
    legendTicks: [2, 5, 15, 40],
    fmt: fmtOne, fmtAxis: fmtTrim, chartModes: LIN_LOG, deltaDigits: 1, goodDir: "down"
  },
  {
    key: "oe_pm25", theme: "environment", tab: "Fine particles", label: "Air pollution: fine particles (PM2.5)", short: "PM2.5",
    unit: "average exposure of the population, µg per m³ (WHO guideline: 5)", unitShort: "µg / m³",
    color: { type: "linear", domain: [4, 28], interpolator: d3.interpolateYlOrBr, t0: 0.05 },
    legendTicks: [5, 10, 15, 20, 25],
    fmt: fmtOne, fmtAxis: fmtTrim, refLines: [{ value: 5, label: "WHO 5" }],
    chartModes: AUTO_ZERO, minSpan: 5, deltaDigits: 1, goodDir: "down"
  },
  {
    key: "oe_patents", theme: "education", tab: "Patents", label: "International patent applications", short: "PATENTS",
    unit: "PCT applications per million people, by the inventor’s home", unitShort: "per million people",
    color: { type: "log", domain: [0.3, 400], interpolator: d3.interpolatePuBuGn, t0: 0.08 },
    legendTicks: [1, 10, 100],
    fmt: fmtOne, fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, deltaDigits: 1, goodDir: "up"
  },
  {
    key: "oe_broadband", theme: "society", tab: "Broadband", label: "Homes with a broadband connection", short: "BROADBAND",
    unit: "% of households", unitShort: "% of households",
    color: { type: "linear", domain: [20, 100], interpolator: d3.interpolatePuBuGn, t0: 0.08 },
    legendTicks: [20, 40, 60, 80, 100], ...percentMetric, goodDir: "up"
  },
  {
    key: "oe_turnout", theme: "society", tab: "Voter turnout", label: "Voter turnout in national elections", short: "TURNOUT",
    unit: "% of registered voters", unitShort: "% of voters",
    color: { type: "linear", domain: [40, 92], interpolator: d3.interpolateViridis, t0: 0 },
    legendTicks: [40, 55, 70, 85], ...percentMetric, goodDir: "up"
  }
];

const REGION_METRICS = { regions: EUROPE_METRICS, oecd: WORLD_REGION_METRICS };
// Starred at first. Most are downloaded only when someone chooses them
const REGION_STARS = {
  regions: EUROPE_METRICS.map(m => m.key).filter(key => key !== "eu_population"),
  oecd: ["oe_gdp", "oe_gdppc", "oe_fertility", "oe_life", "oe_population", "oe_unemployment", "oe_degree", "oe_homicides"]
};
REGION_LISTS.forEach(({ id, publisher }) => {
  REGION_METRICS[id] = REGION_METRICS[id].map(m => ({ ...(m.variants ? {} : { scale: 1, wbCode: null }), footer: "since", fmtShort: m.fmt, ...m }));
  REGION_METRICS[id].forEach(m => {
    resolveVariants(m);
    addIndicator({
      key: m.key, level: id, theme: m.theme, name: m.label, tab: m.tab,
      builtIn: REGION_STARS[id].includes(m.key), popular: true, provider: "regionFile",
      note: `${m.variants ? "US$: nominal, real or PPP" : m.unitShort} · ${publisher}`
    }, `${m.tab} ${m.unit}`);
  });
});

// The other indicators of a list of regions, which come with its map or with the catalogue:
// { key, name, theme, group, unit, regions, years, words, popular, file: [size, fingerprint], world, oecd }
const knownRegionLists = new Set();
function registerRegionIndicators(id, rows) {
  if (knownRegionLists.has(id)) return;
  knownRegionLists.add(id);
  const { folder, publisher } = REGION_LISTS.find(list => list.id === id);
  rows.forEach(row => {
    BUNDLE.files[`${folder}/${row.key}.json`] = row.file;
    if (!row.name) return; // one of the main ones, above
    REGION_METRICS[id].push({
      key: row.key, dataKey: row.key, theme: row.theme, fromList: true, scale: 1, wbCode: null, footer: "since",
      tab: row.name, label: row.name, short: row.name.toUpperCase(), cmpShort: row.short || row.name.split(/[\s,]/)[0].toUpperCase(),
      unit: row.unit, unitShort: shorten(row.unit, 26)
    });
    addIndicator({
      key: row.key, level: id, theme: row.theme, group: row.group, name: row.name, tab: row.name,
      popular: !!row.popular, provider: "regionFile",
      note: `${row.unit} · ${row.regions} regions, ${row.years.join("–")} · ${publisher}`
    }, `${row.group} ${row.words || ""}`);
    if (row.world || row.oecd || id === "oecd") {
      COUNTERPARTS.push({ countries: row.world || "", oecd: id === "oecd" ? row.key : row.oecd || "", regions: id === "oecd" ? "" : row.key });
    }
  });
}
