// =========================================================================
// VIEW STATE, COLOR SCALES & RANKS
// =========================================================================
// Lists of regions, each with its own file, map and indicators. The start of an indicator's
// key tells which list it belongs to.
const REGION_LISTS = [
  { id: "oecd", prefix: "oe_", name: "World’s regions", shortName: "Regions", inText: "the world’s regions", publisher: "OECD", file: "world-regions.json" },
  { id: "regions", prefix: "eu_", name: "Europe’s regions", shortName: "Europe", inText: "Europe’s regions", publisher: "Eurostat", file: "regions.json" }
];
const levelOfKey = key => (REGION_LISTS.find(list => key.startsWith(list.prefix)) || { id: "countries" }).id;

// The app shows one level at a time: countries, or one of the lists of regions (added by
// 31_regions.js when first opened). Everything that depends on the kind of place is read from here.
const LEVELS = {
  countries: {
    id: "countries", isRegions: false, name: "World", shortName: "World",
    one: "country", many: "countries", codeHeader: "iso3",
    metrics: METRICS,
    aggregate: WORLD, aggregateName: "World",
    isPlace: id => id !== WORLD,
    parentName: () => "",
    groups: BUNDLE.regions,
    groupOf: new Map(Object.entries(BUNDLE.regionOf)),
    groupColors: ["#e5484d", "#f2b134", "#4caf50", "#14a3a3", "#7e57c2", "#ec6d2b", "#2f80d1"],
    groupNote: "World Bank regions",
    sizeKey: "population", sizeMax: 1.45e9,
    bubble: { yKey: "fertility", xKey: "gdppc", xLog: true, yLog: false },
    featured: ["ITA", "KOR", "USA", "CHN", "IND", "JPN", "CHL", "URY", "ARG", "KAZ", "NER", "FRA"],
    starters: { left: ["ITA"], right: ["KOR"] },
    home: { rotate: [-14, -36, 0], zoom: 1 }, maxZoom: 12
  }
};
let level = LEVELS.countries;
let activeMetric = level.metrics[0];
let viewYear = null; // null = each country's latest value
let arrival = null; // set on changing the list of places: what was shown first, and the choice behind it (31_regions.js)

// Phones replace the floating windows with a sheet of charts under the globe (files 33-36).
// "on" follows the screen size; the rest describes the sheet.
const phone = {
  on: false,
  wide: false,       // room for two charts side by side (tablets)
  sheet: "none",     // "none" (no charts), "open" or "peek" (charts put away)
  visible: 0,        // height of the sheet on screen, in px
  moving: false,     // being dragged or animated
  compareWith: null  // window waiting for a place to compare, while the search is open
};

function makeColorScale(color) {
  const { type, domain, interpolator, t0 } = color;
  if (type === "diverging") return d3.scaleDiverging(interpolator).domain(domain).clamp(true);
  const interp = t => interpolator(t0 + (1 - t0) * t);
  const s = type === "log" ? d3.scaleSequentialLog(interp) : d3.scaleSequential(interp);
  return s.domain(domain).clamp(true);
}
const colorScales = new Map(DATA_SERIES.map(d => [d.dataKey, makeColorScale(d.color)]));

function legendPos(m, v) {
  const d0 = m.color.domain[0];
  const d1 = m.color.domain[m.color.domain.length - 1];
  const t = m.color.type === "log"
    ? (Math.log(v) - Math.log(d0)) / (Math.log(d1) - Math.log(d0))
    : (v - d0) / (d1 - d0);
  return Math.max(0, Math.min(1, t));
}

let rankInfo = { ranks: new Map(), total: 0 };
let legendFilter = null; // { lo, hi, locked } in [0, 1] scale space
function recomputeRanks() {
  const map = store.get(activeMetric.dataKey);
  if (!map) return;
  const rows = [];
  map.forEach((_, iso3) => {
    if (!level.isPlace(iso3)) return;
    const pt = pointAt(activeMetric, iso3, viewYear);
    if (pt) rows.push([iso3, pt.value]);
  });
  rows.sort((a, b) => b[1] - a[1]);
  rankInfo = { ranks: new Map(rows.map(([iso3], i) => [iso3, i + 1])), total: rows.length };
}

function getCountryFill(iso3) {
  const pt = pointAt(activeMetric, iso3, viewYear);
  const noData = themeColor("--no-data", NO_DATA_FILL);
  if (!pt) return noData;
  const color = colorScales.get(activeMetric.dataKey)(pt.value);
  if (legendFilter) {
    const t = legendPos(activeMetric, pt.value);
    if (t < legendFilter.lo || t > legendFilter.hi) {
      return d3.interpolateRgb(color, noData)(0.78);
    }
  }
  return color;
}
