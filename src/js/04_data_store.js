// =========================================================================
// DATA STORE: metricKey -> Map(iso3 -> entry)
//    entry = { iso3, points: [{year, value}], byYear, first, latest, peak, min, source }
// =========================================================================
// The values of one indicator: place -> entry. Groups of countries (04_groups.js) are found by get()
// and has() only, so whatever goes through all places (map, ranks, colours) sees countries alone.
class SeriesMap extends Map {
  constructor(dataKey) {
    super();
    this.dataKey = dataKey;
    this.groups = new Map();    // group -> entry, or null if there is none
    this.published = new Set(); // groups whose figures came with the indicator
  }

  set(id, entry) {
    if (!GROUPS.has(id)) return super.set(id, entry);
    this.groups.set(id, entry);
    this.published.add(id);
    return this;
  }

  get(id) {
    return GROUPS.has(id) ? groupEntry(this, id) : super.get(id);
  }

  has(id) {
    return GROUPS.has(id) ? !!groupEntry(this, id) : super.has(id);
  }
}

const store = new Map();
const yearRange = new Map(); // metricKey -> [firstYear, lastYear] across countries
const liveState = new Map(); // metricKey -> "pending" | "live" | "failed" (see 25_live_refresh.js)

// The World Bank's figures include UN projections, which are left out here too: only places with
// statistics of their own have later years (found by scripts/un_projections.py). The published
// total of a group keeps them if nearly all its people live in such places: all but Cyprus in the EU.
const MAX_PROJECTED = 0.01; // also in scripts/prepare_groups.py
function isProjection(wbCode, id, year) {
  const limit = BUNDLE.lastRecorded[wbCode]; // [last recorded year, "ITA DEU ..." with later ones]
  if (!limit || year <= limit[0]) return false;
  if (GROUPS.has(id)) return projectedPart(limit, GROUPS.get(id).members).share >= MAX_PROJECTED;
  return !(limit[1] || "").includes(id);
}

// The members without statistics of their own after the last recorded year, and their share of the people
function projectedPart([lastYear, own = ""], members) {
  const people = id => (pointAt(METRIC_BY_KEY.get("population"), id, lastYear) || {}).value;
  const places = members.filter(id => !own.includes(id));
  const share = members.every(people) ? d3.sum(places, people) / d3.sum(members, people) : 1;
  return { places, share };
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
const unpackSeries = ([first, ...values], scale) => values
  .map((value, i) => ({ year: first + i, value: value === null ? null : value * scale }))
  .filter(p => p.value !== null);
function loadPackedSeries(dataKey, raw, scale) {
  const map = new SeriesMap(dataKey);
  for (const [iso3, packed] of Object.entries(raw)) {
    const entry = buildEntry(iso3, unpackSeries(packed, scale), "snapshot");
    if (entry) map.set(iso3, entry);
  }
  store.set(dataKey, map);
  recomputeYearRange(dataKey);
}
DATA_SERIES.forEach(({ dataKey, scale }) => loadPackedSeries(dataKey, BUNDLE.metrics[dataKey] || {}, scale));

// Does the list of places on screen have anything to show for this one?
function hasAnyData(iso3) {
  if (GROUPS.has(iso3)) return !level.isRegions;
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
