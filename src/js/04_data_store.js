// =========================================================================
// DATA STORE: metricKey -> Map(iso3 -> entry)
//    entry = { iso3, points: [{year, value}], byYear, first, latest, peak, min, source }
// =========================================================================
const store = new Map();
const yearRange = new Map(); // metricKey -> [firstYear, lastYear] across countries
const liveState = new Map(); // metricKey -> "pending" | "live" | "failed" (see 25_live_refresh.js)

// The World Bank's figures include UN projections, which are left out here too: only places with
// statistics of their own have later years (found by scripts/un_projections.py)
function isProjection(wbCode, iso3, year) {
  const limit = BUNDLE.lastRecorded[wbCode]; // [last recorded year, "ITA DEU ..." with later ones]
  return !!limit && year > limit[0] && !(limit[1] || "").includes(iso3);
}

function buildEntry(iso3, points, source) {
  const valid = points
    .filter(p => p.value !== null && Number.isFinite(p.value))
    .sort((a, b) => a.year - b.year);
  if (!valid.length) return null;
  let peak = valid[0];
  let min = valid[0];
  for (const p of valid) {
    if (p.value > peak.value) peak = p;
    if (p.value < min.value) min = p;
  }
  return {
    iso3,
    points: valid,
    byYear: new Map(valid.map(p => [p.year, p.value])),
    first: valid[0],
    latest: valid[valid.length - 1],
    peak,
    min,
    source
  };
}

function recomputeYearRange(dataKey) {
  let lo = Infinity;
  let hi = -Infinity;
  store.get(dataKey).forEach((e, iso3) => {
    if (AGGREGATES.has(iso3)) return;
    lo = Math.min(lo, e.first.year);
    hi = Math.max(hi, e.latest.year);
  });
  yearRange.set(dataKey, [lo, hi]);
}

// Series are packed as { place: [firstYear, value, value, null, ...] }
function loadPackedSeries(dataKey, raw, scale) {
  const map = new Map();
  for (const [iso3, arr] of Object.entries(raw)) {
    const y0 = arr[0];
    const pts = [];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i] !== null) pts.push({ year: y0 + i - 1, value: arr[i] * scale });
    }
    const entry = buildEntry(iso3, pts, "snapshot");
    if (entry) map.set(iso3, entry);
  }
  store.set(dataKey, map);
  recomputeYearRange(dataKey);
}
DATA_SERIES.forEach(({ dataKey, scale }) => loadPackedSeries(dataKey, BUNDLE.metrics[dataKey] || {}, scale));

// Does the list of places on screen have anything to show for this one?
function hasAnyData(iso3) {
  for (const [dataKey, map] of store) {
    if (levelOfKey(dataKey) === level.id && map.has(iso3)) return true;
  }
  return false;
}

// Value of a metric for a country at a given year (null year = latest available)
function pointAt(m, iso3, year) {
  const e = store.get(m.dataKey).get(iso3);
  if (!e) return null;
  if (year === null) return e.latest;
  for (let y = year; y >= year - CARRY_YEARS; y--) {
    const v = e.byYear.get(y);
    if (v !== undefined) return { year: y, value: v };
  }
  return null;
}
