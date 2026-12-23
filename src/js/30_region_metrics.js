// =========================================================================
// INDICATORS FOR EUROPEAN REGIONS — same fields as in 03_metrics.js.
//     The values come from scripts/prepare_regions.py; every key starts with "eu_".
// =========================================================================
const fmtWhole = d3.format(",.0f");
const fmtEuro = v => `€${fmtWhole(v)}`;
const fmtOne = v => v.toFixed(1);
const fmtPct = v => `${v.toFixed(1)}%`;
const LIN_LOG = [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }];
const AUTO_ZERO = [{ id: "auto", label: "Auto" }, { id: "lin", label: "From 0" }];
const percentMetric = { fmt: fmtPct, fmtAxis: v => `${fmtTrim(v)}%`, chartModes: AUTO_ZERO, minSpan: 4, deltaDigits: 1, deltaUnit: " pts" };

const REGION_METRICS = [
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
    legendTicks: [1, 1.4, 1.8, 2.1],
    fmt: v => v.toFixed(2), fmtAxis: fmtTrim,
    refLines: [{ value: 2.1, label: "2.1 repl." }],
    chartModes: AUTO_ZERO, minSpan: 0.6, goodDir: "up"
  },
  {
    key: "eu_life", theme: "health", tab: "Life exp.", label: "Life expectancy", short: "LIFE",
    unit: "years, at birth", unitShort: "years at birth",
    color: { type: "linear", domain: [72, 85], interpolator: d3.interpolateYlGnBu, t0: 0.08 },
    legendTicks: [72, 76, 80, 84],
    fmt: fmtOne, fmtAxis: fmtTrim, chartModes: AUTO_ZERO, minSpan: 5, deltaDigits: 1, deltaUnit: " yrs", goodDir: "up"
  },
  {
    key: "eu_age", theme: "population", tab: "Median age", label: "Median age", short: "AGE",
    unit: "years", unitShort: "years",
    color: { type: "linear", domain: [32, 52], interpolator: d3.interpolateBlues, t0: 0.08 },
    legendTicks: [35, 40, 45, 50],
    fmt: fmtOne, fmtAxis: fmtTrim, chartModes: AUTO_ZERO, minSpan: 5, deltaDigits: 1, deltaUnit: " yrs", goodDir: null
  },
  {
    key: "eu_density", theme: "population", tab: "Density", label: "Population density", short: "DENSITY",
    unit: "people per km²", unitShort: "people / km²",
    color: { type: "log", domain: [10, 2000], interpolator: d3.interpolatePurples, t0: 0.1 },
    legendTicks: [10, 50, 200, 1000],
    fmt: v => (v < 100 ? v.toFixed(1) : fmtWhole(v)), fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  },
  {
    key: "eu_tourism", theme: "economy", tab: "Tourism", label: "Tourist nights per resident", short: "TOURISM", scale: 1e-3,
    unit: "nights in hotels, campsites and other lodging per resident, per year", unitShort: "nights / resident",
    color: { type: "log", domain: [1, 40], interpolator: d3.interpolateYlOrBr, t0: 0.08 },
    legendTicks: [1, 3, 10, 30],
    fmt: fmtOne, fmtAxis: v => fmtCompactAxis(v), chartModes: LIN_LOG, goodDir: null
  }
].map(m => ({ scale: 1, wbCode: null, footer: "since", fmtShort: m.fmt, ...m, dataKey: m.key }));

REGION_METRICS.forEach(m => addIndicator({
  key: m.key, level: "regions", builtIn: true, theme: m.theme, name: m.label, tab: m.tab,
  note: `${m.unitShort} · Eurostat`
}, `${m.tab} ${m.unit}`));
