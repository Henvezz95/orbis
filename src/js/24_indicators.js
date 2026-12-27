// =========================================================================
// INDICATORS — loading one from the catalogue, choosing what is shown,
//     the starred ones, and keeping the indicator when the place changes
// =========================================================================
// ---- From downloaded values to a metric with colours, formats and scales ----
function plainNumber(v) {
  const a = Math.abs(v);
  if (a >= 1e4) return fmtCompact(v);
  if (a >= 100) return d3.format(",.0f")(v);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return d3.format(".2~r")(v); // two significant digits below 1
}

// For counts and ratings: "3", not "3.00"; the average of a group can still have decimals
const wholeNumber = v => (Number.isInteger(v) && Math.abs(v) < 1e4 ? d3.format(",d")(v) : plainNumber(v));

function axisNumber(v) {
  return Math.abs(v) >= 1e4 ? fmtCompactAxis(v) : fmtTrim(+v.toPrecision(3));
}

const signedDegrees = digits => v => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)} °C`;

const THEME_COLORS = {
  economy: d3.interpolateYlGn,
  work: d3.interpolateOrRd,
  population: d3.interpolatePurples,
  health: d3.interpolateYlGnBu,
  education: d3.interpolatePuBu,
  environment: d3.interpolateYlOrBr,
  food: d3.interpolateYlGn,
  society: d3.interpolateViridis
};

// By name in the lists of indicators for regions ("colors"), where the colour of the theme would mislead
const NAMED_COLORS = {
  heat: t => d3.interpolateRdYlBu(1 - t), // cold blue, warm red
  water: d3.interpolateYlGnBu,
  cold: d3.interpolateBlues,
  fire: d3.interpolateYlOrRd,
  plain: d3.interpolateBlues, // neither good nor bad
  good: d3.interpolateGreens,
  bad: d3.interpolateOrRd
};

// format: "percent", "dollar", "euro", "temperature" (a change in °C), "degrees" or "number"
function inferDisplay(format, values, { warmLimit, isWhole, theme, colors, scale }) {
  const isPct = format === "percent";
  const currency = { dollar: "$", euro: "€" }[format];
  const sorted = values.slice().sort(d3.ascending);
  const lo = d3.quantileSorted(sorted, 0.05);
  const hi = d3.quantileSorted(sorted, 0.95);
  const min = sorted[0];
  // Amounts such as harvests: zero in many countries, and very different in size in the others
  const above0 = sorted.filter(v => v > 0);
  const [low, middle] = [0.1, 0.5].map(p => d3.quantileSorted(above0, p));
  const isAmount = !isPct && min === 0 && above0.length > 20 && hi / low > 1000 && hi / middle > 10;
  const seqRamp = NAMED_COLORS[colors] || THEME_COLORS[theme] || d3.interpolatePuBuGn;

  let color;
  let legendTicks;
  if (warmLimit) {
    color = { type: "diverging", domain: [-warmLimit, 0, warmLimit], interpolator: t => d3.interpolateRdBu(1 - t), t0: 0 };
    legendTicks = d3.scaleLinear().domain([-warmLimit, warmLimit]).ticks(4);
  } else if (lo < 0 && hi > 0 && !colors) {
    const m = Math.max(-lo, hi);
    color = { type: "diverging", domain: [-m, 0, m], interpolator: d3.interpolateRdBu, t0: 0 };
    legendTicks = d3.scaleLinear().domain([-m, m]).ticks(4);
  } else if (scale !== "linear" && (isAmount || (min >= 0 && lo > 0 && hi / lo > 30))) {
    const domain = [isAmount ? low : lo, hi];
    color = { type: "log", domain, interpolator: seqRamp, t0: 0.1 };
    legendTicks = yTicksFor(d3.scaleLog().domain(domain), true).slice(0, 6);
  } else {
    const max = sorted[sorted.length - 1];
    // Mostly identical values (often zeros): fall back to the full range
    const d = lo !== hi ? [lo, hi] : min !== max ? [min, max] : [min, min + 1];
    color = { type: "linear", domain: d, interpolator: seqRamp, t0: colors === "heat" ? 0 : 0.1 };
    legendTicks = d3.scaleLinear().domain(d).ticks(4);
  }

  const isTemperature = format === "temperature";
  const number = format === "degrees" ? (v => `${v.toFixed(1)} °C`) : isWhole ? wholeNumber : plainNumber;
  const fmt = isTemperature ? signedDegrees(2) : currency ? (v => (Math.abs(v) < 1000 ? currency + plainNumber(v) : fmtCompact(v, currency))) : isPct ? (v => `${number(v)}%`) : number;
  const fmtAxis = isTemperature ? (v => `${axisNumber(v)}°`) : currency ? (v => fmtCompactAxis(v, currency)) : isPct ? (v => `${axisNumber(v)}%`) : format === "degrees" ? (v => `${axisNumber(v)}°`) : axisNumber;
  const maxAbs = d3.max(values, v => Math.abs(v));
  return {
    color,
    legendTicks,
    fmt,
    fmtAxis,
    allowNegative: min < 0,
    chartModes: color.type === "log" && min > 0
      ? [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }]
      : [{ id: "auto", label: "Auto" }, { id: "lin", label: "From 0" }],
    deltaDigits: maxAbs < 10 ? 2 : maxAbs < 1000 ? 1 : 0,
    deltaUnit: isPct ? " pts" : ""
  };
}

async function downloadIndicator(entry) {
  const provider = PROVIDERS[entry.provider];
  if (provider.open) return provider.open(entry);
  const { points, label, short, unit, format, credit, source, built, about, aboutSource, notes, removed, fills } = await provider.load(entry);

  const dataKey = `catalogue:${entry.key}`;
  const map = new SeriesMap(dataKey);
  points.forEach((pts, iso3) => {
    const series = buildEntry(iso3, pts, "live");
    if (series) map.set(iso3, series);
  });
  const latestValues = Array.from(map.entries()).filter(([k]) => k !== WORLD).map(([, e]) => e.latest.value);
  if (latestValues.length < 5) throw new Error(`only ${countText(latestValues.length, "country has", "countries have")} data for it`);

  const isWhole = Array.from(points.values()).every(list => list.every(p => Number.isInteger(p.value)));
  const display = inferDisplay(format, latestValues, { warmLimit: WARM_COLOR_LIMITS[entry.key], isWhole, theme: entry.theme });
  // The full history may go below zero even if the latest values do not
  display.allowNegative = Array.from(map.values()).some(e => e.min.value < 0);
  store.set(dataKey, map);
  recomputeYearRange(dataKey);
  colorScales.set(dataKey, makeColorScale(display.color));
  liveState.set(dataKey, built ? "snapshot" : "live");

  const metric = {
    key: entry.key,
    fromCatalogue: true,
    dataKey,
    scale: 1,
    wbCode: null, // already live
    tab: label,
    label,
    short: label.toUpperCase(),
    cmpShort: short || label.split(/[\s,]/)[0].toUpperCase(),
    unit: unit || "value",
    unitShort: unit ? shorten(unit, 26) : "value",
    ...display,
    fmtShort: display.fmt,
    footer: "since",
    goodDir: null,
    worldLine: map.has(WORLD),
    worldLabel: "World",
    sourceText: credit,
    source,
    about,
    aboutSource,
    notes,
    removed,
    fills,
    built,
    liveLabel: `Live ${provider.name}`
  };
  METRIC_BY_KEY.set(entry.key, metric);
  return metric;
}

const downloads = new Map(); // key -> promise, so that nothing is downloaded twice
function loadIndicator(key) {
  if (METRIC_BY_KEY.has(key)) return Promise.resolve(METRIC_BY_KEY.get(key));
  if (!downloads.has(key)) {
    downloads.set(key, downloadIndicator(INDICATOR_BY_KEY.get(key)).finally(() => {
      downloads.delete(key);
      arrived.delete(key);
    }));
  }
  return downloads.get(key);
}

// Loads an indicator if needed; tells the user and returns null when that fails
async function loadWithNotice(key) {
  if (METRIC_BY_KEY.has(key)) return METRIC_BY_KEY.get(key);
  const entry = INDICATOR_BY_KEY.get(key);
  const from = entry.provider === "regionFile" ? "" : ` from ${PROVIDERS[entry.provider].name}`;
  try {
    return await withBanner(key, `Loading “${entry.name}”${from}…`, () => loadIndicator(key));
  } catch (err) {
    showToast(`Couldn’t load “${shorten(entry.name, 40)}”: ${err.message}`);
    return null;
  }
}

let lastWanted = null; // when two downloads overlap, the last choice wins
async function showIndicator(key) {
  if (!INDICATOR_BY_KEY.has(key) && !catalogueLoaded) {
    try { await ensureCatalogue(); } catch (_) { return false; }
  }
  const entry = INDICATOR_BY_KEY.get(key);
  if (!entry) return false;
  if (entry.level !== level.id) return setLevel(entry.level, { indicator: key });
  arrival = null; // chosen by the user, no longer carried over from another list of places
  lastWanted = key;
  const metric = await loadWithNotice(key);
  if (!metric || lastWanted !== key || entry.level !== level.id) return false;
  setMetric(metric);
  return true;
}

// ---- Starred indicators: the shortcuts in the bar and the cells of every chart window ----
//      Kept in this browser, one selection for each list of places.
const MAX_STARRED = 12;
const STAR_STORE = "orbis.starred";
const starred = readStarred();

function readStarred() {
  try {
    return JSON.parse(localStorage.getItem(STAR_STORE)) || {};
  } catch (_) {
    return {}; // private window, or storage switched off
  }
}

const originalStars = levelId => INDICATORS.filter(d => d.builtIn && d.level === levelId).map(d => d.key);
function starredKeys(levelId = level.id) {
  const own = starred[levelId];
  return Array.isArray(own) ? own.map(currentKey).filter(key => !catalogueLoaded || INDICATOR_BY_KEY.has(key)) : originalStars(levelId);
}
const starredEntries = () => starredKeys().map(key => INDICATOR_BY_KEY.get(key)).filter(Boolean);
const isStarred = key => starredKeys(INDICATOR_BY_KEY.get(key).level).includes(key);

// Starred indicators with loaded values, plus the one on screen when it is not starred
function shownMetrics(current = activeMetric) {
  const list = starredKeys().filter(key => METRIC_BY_KEY.has(key)).map(key => METRIC_BY_KEY.get(key));
  return list.includes(current) ? list : [...list, current];
}

// What the windows offer: these, and the starred indicators of the regions still to be downloaded
function offeredMetrics(current = activeMetric) {
  const shown = shownMetrics(current);
  if (!level.isRegions) return shown.map(m => ({ m, key: m.key, isLoaded: true }));
  const keys = starredKeys();
  return [...keys, ...shown.map(m => m.key).filter(key => !keys.includes(key))]
    .map(key => ({ m: level.metrics.find(m => m.key === key), key, isLoaded: METRIC_BY_KEY.has(key) }));
}

function setStarred(levelId, keys) {
  if (keys) starred[levelId] = keys;
  else delete starred[levelId];
  try {
    if (!lesson) localStorage.setItem(STAR_STORE, JSON.stringify(starred)); // a star of the guide is not one of the user
  } catch (_) {
    // They still apply until the page is closed
  }
  if (levelId === level.id) refreshStarred();
}

function toggleStar(key) {
  const levelId = INDICATOR_BY_KEY.get(key).level;
  const keys = starredKeys(levelId);
  if (keys.includes(key)) {
    setStarred(levelId, keys.filter(k => k !== key));
  } else if (keys.length >= MAX_STARRED) {
    showToast(`Up to ${MAX_STARRED} indicators can be starred: remove one first`);
  } else {
    setStarred(levelId, [...keys, key]);
    if (levelId === level.id) loadStarred();
  }
}

function refreshStarred() {
  renderBar();
  openWindows.forEach(st => whenNear(st, () => renderPopup(st, false)));
  redrawTools();
}

// Starred catalogue indicators download in the background, one at a time
async function loadStarred() {
  if (level.isRegions && !Array.isArray(starred[level.id])) return; // the first choice of tabs waits for a click
  const raw = starredKeys();
  if (raw.some(key => !INDICATOR_BY_KEY.has(key))) {
    try { await ensureCatalogue(); } catch (_) { return; }
  }
  const missing = starredKeys().filter(key => INDICATOR_BY_KEY.has(key) && !METRIC_BY_KEY.has(key));
  let loaded = 0;
  for (const key of missing) {
    try {
      await loadIndicator(key);
      loaded++;
    } catch (_) {
      // Its shortcut stays in the bar; choosing it tries again and explains the problem
    }
  }
  if (loaded) refreshStarred();
}

// ---- The indicator stays on screen when the place changes ----
// The same quantity in each list of places; a blank means that the list does not have it
const COUNTERPARTS = [
  // countries, world's regions, Europe's regions
  ["gdp", "oe_gdp", ""],
  ["gdppc", "oe_gdppc", "eu_gdp"],
  ["gdppc", "oe_gdppc", "eu_gdp_pps"],
  ["fertility", "oe_fertility", "eu_fertility"],
  ["lifeexp", "oe_life", "eu_life"],
  ["medage", "", "eu_age"],
  ["population", "oe_population", "eu_population"],
  ["SL.UEM.TOTL.ZS", "oe_unemployment", "eu_unemployment"],
  ["EN.POP.DNST", "oe_density", "eu_density"],
  ["GB.XPD.RSDV.GD.ZS", "", "eu_rd"],
  ["", "oe_income", "eu_income"],
  ["", "oe_degree", "eu_degree"],
  ["SP.DYN.IMRT.IN", "oe_infant", ""],
  ["VC.IHR.PSRC.P5", "oe_homicides", ""],
  ["SP.POP.65UP.TO.ZS", "oe_elderly", ""],
  ["EN.ATM.PM25.MC.M3", "oe_pm25", ""],
  ["EN.GHG.ALL.PC.CE.AR5", "oe_ghg", ""]
].map(([countries, oecd, regions]) => ({ countries, oecd, regions }));
// Not the same, but the nearest one
const NEAREST = {
  countries: {
    eu_income: "gdppc", oe_income: "gdppc", eu_degree: "SE.TER.CUAT.BA.ZS", oe_degree: "SE.TER.CUAT.BA.ZS",
    eu_poverty: "SI.POV.NAHC", eu_tourism: "ST.INT.ARVL", oe_broadband: "IT.NET.USER.ZS", oe_patents: "IP.PAT.RESD"
  },
  oecd: {
    u5mr: "oe_infant", medage: "oe_elderly", eu_age: "oe_elderly", eu_poverty: "oe_income", eu_rd: "oe_patents", eu_tourism: "oe_gdppc",
    "SE.TER.CUAT.BA.ZS": "oe_degree", "IT.NET.USER.ZS": "oe_broadband", "IP.PAT.RESD": "oe_patents", "EN.GHG.CO2.PC.CE.AR5": "oe_ghg"
  },
  regions: {
    gdp: "eu_gdp", oe_gdp: "eu_gdp", u5mr: "eu_life", oe_infant: "eu_life",
    oe_elderly: "eu_age", oe_patents: "eu_rd",
    "SE.TER.CUAT.BA.ZS": "eu_degree", "SI.POV.NAHC": "eu_poverty", "ST.INT.ARVL": "eu_tourism"
  }
};

// { key, same } of the indicator to show in another list of places
function counterpartOf(key, levelId) {
  const { level: from, theme } = INDICATOR_BY_KEY.get(key);
  if (from === levelId) return { key, same: true };
  const pairs = COUNTERPARTS.filter(p => p[from] === key && p[levelId]);
  // Europe has two versions of GDP per capita
  if (pairs.length) return { key: pairs[pairs.length > 1 && gdpMeasure === "ppp" ? 1 : 0][levelId], same: true };
  if (NEAREST[levelId][key]) return { key: NEAREST[levelId][key], same: false };
  const candidates = INDICATORS.filter(d => d.level === levelId && d.builtIn);
  return { key: (candidates.find(d => d.theme === theme) || candidates[0]).key, same: false };
}
