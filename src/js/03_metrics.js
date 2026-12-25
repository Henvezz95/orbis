// =========================================================================
// METRIC REGISTRY — the built-in indicators; add one with one entry here
//    (plus its series in the data bundle).
//    scale:      multiply stored bundle values by this to get real units
//    wbCode:     World Bank indicator used for the optional live refresh
//    color:      globe color scale (t0 trims the near-white end of the ramp)
//    theme:      where it is listed (THEMES in 23_catalogue.js)
//    about:      what it measures, shown behind the "i" under a chart
//    chartModes: Y-axis options in chart windows ("auto", "lin", "log" or a fixed domain)
//    goodDir:    which direction colors the footer delta green (null = neutral)
// =========================================================================
// GDP measure shared by the globe, legend and every window (GDP + GDP per capita)
const GDP_MEASURES = [
  { id: "nominal", label: "Nominal", short: "NOM",
    title: "Current US$ at market exchange rates — the headline figure (includes inflation)" },
  { id: "real", label: "Real", short: "REAL",
    title: "Constant prices — inflation removed, so the chart shows real growth" },
  { id: "ppp", label: "PPP", short: "PPP",
    title: "Purchasing power parity — adjusted for the different price levels of countries" }
];
let gdpMeasure = "nominal";

const METRICS = [
  {
    key: "gdp", theme: "economy", tab: "GDP", label: "GDP", short: "GDP",
    about: "The value of all goods and services produced in a country in a year. Nominal: in the prices and exchange rates of that year. Real: without inflation, in the prices of 2015. PPP: adjusted for the different price levels of countries, in the prices of 2021.",
    // unit, unitShort, color, legendTicks, wbCode and dataKey come from the selected GDP measure
    variants: {
      nominal: {
        dataKey: "gdp", scale: 1e6, wbCode: "NY.GDP.MKTP.CD",
        unit: "current US$ (nominal, market exchange rates)", unitShort: "current US$",
        color: { type: "log", domain: [1e9, 3e13], interpolator: d3.interpolateGreens, t0: 0.12 },
        legendTicks: [1e9, 1e10, 1e11, 1e12, 1e13]
      },
      real: {
        dataKey: "gdp_real", scale: 1e6, wbCode: "NY.GDP.MKTP.KD",
        unit: "constant 2015 US$ (inflation-adjusted)", unitShort: "2015 US$",
        color: { type: "log", domain: [1e9, 3e13], interpolator: d3.interpolateGreens, t0: 0.12 },
        legendTicks: [1e9, 1e10, 1e11, 1e12, 1e13]
      },
      ppp: {
        dataKey: "gdp_ppp", scale: 1e6, wbCode: "NY.GDP.MKTP.PP.KD",
        unit: "PPP, constant 2021 int'l $ (price levels + inflation adjusted)", unitShort: "PPP 2021 int'l $",
        color: { type: "log", domain: [3e9, 4e13], interpolator: d3.interpolateGreens, t0: 0.12 },
        legendTicks: [1e10, 1e11, 1e12, 1e13]
      }
    },
    fmt: v => fmtCompact(v, "$"), fmtShort: v => fmtCompact(v, "$"), fmtAxis: v => fmtCompactAxis(v, "$"),
    chartModes: [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }],
    footer: "since", goodDir: null, worldLine: false, worldLabel: "World total"
  },
  {
    key: "gdppc", theme: "economy", tab: "GDP/capita", label: "GDP per capita", short: "GDP/CAP",
    about: "GDP divided by the number of people: how much a country produces per person, not how much people earn. Nominal: in the prices and exchange rates of that year. Real: without inflation, in the prices of 2015. PPP: adjusted for the different price levels of countries, in the prices of 2021.",
    variants: {
      nominal: {
        dataKey: "gdppc_nom", scale: 1, wbCode: "NY.GDP.PCAP.CD",
        unit: "current US$ (nominal, market exchange rates)", unitShort: "current US$",
        color: { type: "log", domain: [400, 1e5], interpolator: d3.interpolateYlGn, t0: 0.08 },
        legendTicks: [500, 2000, 10000, 50000]
      },
      real: {
        dataKey: "gdppc", scale: 1, wbCode: "NY.GDP.PCAP.KD",
        unit: "constant 2015 US$ (inflation-adjusted)", unitShort: "2015 US$",
        color: { type: "log", domain: [400, 9e4], interpolator: d3.interpolateYlGn, t0: 0.08 },
        legendTicks: [500, 2000, 10000, 50000]
      },
      ppp: {
        dataKey: "gdppc_ppp", scale: 1, wbCode: "NY.GDP.PCAP.PP.KD",
        unit: "PPP, constant 2021 int'l $ (price levels + inflation adjusted)", unitShort: "PPP 2021 int'l $",
        color: { type: "log", domain: [1000, 1.3e5], interpolator: d3.interpolateYlGn, t0: 0.08 },
        legendTicks: [2000, 5000, 20000, 100000]
      }
    },
    fmt: fmtUsd, fmtShort: v => fmtCompact(v, "$"), fmtAxis: v => fmtCompactAxis(v, "$"),
    chartModes: [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }],
    footer: "since", goodDir: "up", worldLine: true, worldLabel: "World avg"
  },
  {
    key: "fertility", theme: "population", tab: "Fertility", label: "Fertility rate", short: "TFR",
    about: "How many children a woman would have in her life if the birth rates of that year stayed the same at every age. Without migration, a population keeps its size at about 2.1.",
    unit: "children per woman (total fertility rate)", unitShort: "children / woman",
    scale: 1, wbCode: "SP.DYN.TFRT.IN",
    color: { type: "linear", domain: [0.8, 6.5], interpolator: d3.interpolateYlOrRd, t0: 0 },
    legendTicks: [1, 2.1, 3.5, 5, 6.5],
    fmt: v => v.toFixed(2), fmtShort: v => v.toFixed(2), fmtAxis: fmtTrim,
    refLines: [{ value: 2.1, label: "2.1 repl.", forceVisible: true }],
    chartModes: [{ id: "auto", label: "Auto" }, { id: "fixed", label: "0–8", domain: [0, 8] }],
    minSpan: 1.5,
    hoverExtra: v => { const d = v - 2.1; return ` (${d >= 0 ? "+" : ""}${d.toFixed(2)} vs 2.1)`; },
    note: v => (v < 2.1 ? "Below 2.1 replacement" : "Above 2.1 replacement"),
    footer: "peak", goodDir: "up", worldLine: true, worldLabel: "World avg"
  },
  {
    key: "u5mr", theme: "health", tab: "Child mortality", label: "Under-5 mortality", short: "U5MR",
    about: "How many of 1,000 children born alive would die before their fifth birthday at the death rates of that year.",
    unit: "deaths before age 5 per 1,000 live births", unitShort: "per 1,000 births",
    scale: 1, wbCode: "SH.DYN.MORT",
    color: { type: "log", domain: [2, 150], interpolator: d3.interpolateRdPu, t0: 0.08 },
    legendTicks: [2, 5, 10, 25, 50, 150],
    fmt: v => v.toFixed(1), fmtShort: v => v.toFixed(1), fmtAxis: fmtTrim,
    refLines: [{ value: 25, label: "SDG 25" }],
    chartModes: [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }],
    note: v => (v <= 25 ? "Meets SDG 3.2 target (≤25)" : "Above SDG 3.2 target (25)"),
    footer: "since", goodDir: "down", worldLine: true, worldLabel: "World"
  },
  {
    key: "lifeexp", theme: "health", tab: "Life exp.", label: "Life expectancy", short: "LIFE",
    about: "How many years a newborn would live if the death rates of that year stayed the same. It is not a forecast for the children born then.",
    unit: "years, at birth", unitShort: "years at birth",
    scale: 1, wbCode: "SP.DYN.LE00.IN",
    color: { type: "linear", domain: [50, 85], interpolator: d3.interpolateYlGnBu, t0: 0.08 },
    legendTicks: [50, 60, 70, 80],
    fmt: v => v.toFixed(1), fmtShort: v => v.toFixed(1), fmtAxis: fmtTrim,
    chartModes: [{ id: "auto", label: "Auto" }, { id: "fixed", label: "0–90", domain: [0, 90] }],
    minSpan: 5, deltaDigits: 1, deltaUnit: " yrs",
    footer: "since", goodDir: "up", worldLine: true, worldLabel: "World"
  },
  {
    key: "hdi", theme: "society", tab: "HDI", label: "Human Development Index", short: "HDI",
    about: "An index of the UN Development Programme from 0 to 1. It combines life expectancy, years of schooling (those of adults and those expected for children) and income per person.",
    unit: "UNDP index, 0–1", unitShort: "index 0–1",
    scale: 1, wbCode: null,
    color: { type: "linear", domain: [0.35, 0.95], interpolator: d3.interpolateViridis, t0: 0 },
    legendTicks: [0.4, 0.55, 0.7, 0.8, 0.9],
    fmt: v => v.toFixed(3), fmtShort: v => v.toFixed(3), fmtAxis: v => v.toFixed(2),
    refLines: [{ value: 0.8, label: "very high" }, { value: 0.7, label: "high" }, { value: 0.55, label: "medium" }],
    chartModes: [{ id: "auto", label: "Auto" }, { id: "fixed", label: "0–1", domain: [0, 1] }],
    minSpan: 0.1, deltaDigits: 3,
    note: v => (v >= 0.8 ? "Very high development" : v >= 0.7 ? "High development" : v >= 0.55 ? "Medium development" : "Low development"),
    footer: "since", goodDir: "up", worldLine: true, worldLabel: "World"
  },
  {
    key: "medage", theme: "population", tab: "Median age", label: "Median age", short: "AGE",
    about: "Half of the people are younger than this, and half are older.",
    unit: "years", unitShort: "years",
    scale: 1, wbCode: null,
    color: { type: "linear", domain: [15, 50], interpolator: d3.interpolateBlues, t0: 0.12 },
    legendTicks: [20, 30, 40, 50],
    fmt: v => v.toFixed(1), fmtShort: v => v.toFixed(1), fmtAxis: fmtTrim,
    chartModes: [{ id: "auto", label: "Auto" }, { id: "fixed", label: "0–60", domain: [0, 60] }],
    minSpan: 5, deltaDigits: 1, deltaUnit: " yrs",
    footer: "since", goodDir: null, worldLine: true, worldLabel: "World"
  },
  {
    key: "population", theme: "population", tab: "Population", label: "Population", short: "POP",
    about: "All residents in the middle of the year, whatever their citizenship or legal status.",
    unit: "total population", unitShort: "people",
    scale: 1e3, wbCode: "SP.POP.TOTL",
    color: { type: "log", domain: [2e5, 1.5e9], interpolator: d3.interpolatePurples, t0: 0.15 },
    legendTicks: [1e6, 1e7, 1e8, 1e9],
    fmt: v => fmtCompact(v), fmtShort: v => fmtCompact(v), fmtAxis: v => fmtCompactAxis(v),
    chartModes: [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }],
    footer: "since", goodDir: null, worldLine: false, worldLabel: "World total"
  }
];
// Every metric whose values are loaded; 24_indicators.js and 31_regions.js add to it
const METRIC_BY_KEY = new Map(METRICS.map(m => [m.key, m]));

// Variant metrics resolve these fields from the selected GDP measure; others use their own key
function resolveVariants(m) {
  if (!m.variants) {
    m.dataKey = m.key;
    return;
  }
  ["dataKey", "scale", "wbCode", "unit", "unitShort", "color", "legendTicks"].forEach(prop => {
    Object.defineProperty(m, prop, { get: () => m.variants[gdpMeasure][prop] });
  });
}
METRICS.forEach(resolveVariants);

// Every data series in the bundle: { dataKey, scale, color }
const seriesOf = m => (m.variants ? Object.values(m.variants) : [m]);
const DATA_SERIES = METRICS.flatMap(seriesOf);
