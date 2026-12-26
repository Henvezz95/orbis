// =========================================================================
// HISTORICAL EVENTS & CRISIS DETECTION
//     GLOBAL_EVENTS are shaded on every chart; LOCAL_EVENTS mark the countries
//     involved. One-year anomalies are also detected in the data itself and
//     matched to a listed event (local first, then global) when one covers
//     that year (or the year before); otherwise they are flagged as unexplained.
// =========================================================================

// Edit these lists in data/events.json (end: null = still ongoing at the end of the data)
const GLOBAL_EVENTS = BUNDLE.events.global;
const LOCAL_EVENTS = BUNDLE.events.local;

let eventsGlobal = true; // shaded bands for global events
let eventsLocal = true;  // country events + detected anomalies

const localEventsByCountry = new Map();
LOCAL_EVENTS.forEach(ev => {
  ev.endYear = ev.end === null ? LAST_DATA_YEAR : ev.end;
  ev.countries.forEach(iso3 => {
    if (!localEventsByCountry.has(iso3)) localEventsByCountry.set(iso3, []);
    localEventsByCountry.get(iso3).push(ev);
  });
});

function eventRangeText(ev) {
  if (ev.end === null) return `${ev.start}–`;
  return ev.start === ev.end ? `${ev.start}` : `${ev.start}–${ev.end}`;
}

function eventLabel(ev) {
  // Skip the range when the name already carries the year (e.g. "1988 Sudan famine")
  return ev.name.includes(String(ev.start)) ? ev.name : `${ev.name} (${eventRangeText(ev)})`;
}

function localEventsAt(iso3, year, slack = 0) {
  return (localEventsByCountry.get(iso3) || []).filter(ev => year >= ev.start && year <= ev.endYear + slack);
}

// A year with fewer births, for example, says nothing about GDP
const concerns = (ev, metricKey) => ev.type !== "demographic" || /^(fertility|population|medage|SP\.)/.test(metricKey);

function globalEventsAt(year, slack = 0, metricKey = null) {
  return GLOBAL_EVENTS.filter(ev => year >= ev.start && year <= ev.end + slack &&
    (metricKey === null || ev.explains.includes(metricKey)));
}

// Anomaly rules, run once on the embedded series.
// "neighbours": the year vs the median of up to two years on each side (so the years
// around a one-year dip are not flagged as spikes); "yoy": a fall vs the previous year.
const ANOMALY_RULES = [
  {
    dataKey: "u5mr", metrics: ["u5mr"], kind: "neighbours",
    test: (v, base) => {
      return v >= base * 1.35 && v - base >= 5
        ? `Child mortality spike: ${v.toFixed(0)} vs ~${base.toFixed(0)} in surrounding years`
        : null;
    }
  },
  {
    dataKey: "lifeexp", metrics: ["lifeexp"], kind: "neighbours",
    test: (v, base) => {
      return base - v >= 3
        ? `Life expectancy drop: ${v.toFixed(1)} vs ~${base.toFixed(1)} yrs in surrounding years`
        : null;
    }
  },
  {
    dataKey: "fertility", metrics: ["fertility"], kind: "neighbours",
    test: (v, base) => {
      return Math.abs(v - base) / base >= 0.12
        ? `Fertility ${v > base ? "spike" : "dip"}: ${v.toFixed(2)} vs ~${base.toFixed(2)} in surrounding years`
        : null;
    }
  },
  {
    // Real (constant 2015 US$) series, so exchange-rate swings don't count as crises
    dataKey: "gdppc", metrics: ["gdp", "gdppc"], kind: "yoy",
    test: (v, prev) => {
      const change = v / prev - 1;
      return change <= -0.10 ? `Real GDP per capita fell ${Math.abs(change * 100).toFixed(0)}% in one year` : null;
    }
  }
];

// Tiny populations make year-to-year data noisy; skip anomaly detection below this size
const MIN_POP_FOR_ANOMALIES = 500e3;
const popStore = store.get("population");

function surroundingMedian(by, year) {
  const vals = [year - 2, year - 1, year + 1, year + 2].map(y => by.get(y)).filter(v => v !== undefined);
  if (vals.length < 3 || by.get(year - 1) === undefined || by.get(year + 1) === undefined) return null;
  return d3.median(vals);
}

const anomalies = new Map(); // iso3 -> [{ year, metrics, detail }]
ANOMALY_RULES.forEach(rule => {
  const series = store.get(rule.dataKey);
  if (!series) return;
  series.forEach((entry, iso3) => {
    if (iso3 === WORLD) return;
    const pop = popStore.get(iso3);
    if (pop && pop.latest.value < MIN_POP_FOR_ANOMALIES) return;
    const by = entry.byYear;
    entry.points.forEach(({ year, value }) => {
      let detail = null;
      if (rule.kind === "yoy") {
        const prev = by.get(year - 1);
        if (prev !== undefined && prev > 0) detail = rule.test(value, prev);
      } else {
        const base = surroundingMedian(by, year);
        if (base !== null && base > 0) detail = rule.test(value, base);
      }
      if (!detail) return;
      if (!anomalies.has(iso3)) anomalies.set(iso3, []);
      anomalies.get(iso3).push({ year, metrics: rule.metrics, detail });
    });
  });
});

// Seed precomputed real GDP/capita crisis anomalies (gdppc is loaded on demand)
Object.entries(BUNDLE.gdpAnomalies || {}).forEach(([iso3, hits]) => {
  if (!anomalies.has(iso3)) anomalies.set(iso3, []);
  hits.forEach(([year, pct]) => {
    anomalies.get(iso3).push({ year, metrics: ["gdp", "gdppc"], detail: `Real GDP per capita fell ${pct}% in one year` });
  });
});

// Flags drawn on a country's chart for one metric: [{ year, explained, lines }]
const flagCache = new Map();
// The indicators of the lists are of all kinds: a year stands out only against the usual ups and downs
// of the same series, and where many years do, jumps are normal for it and none is marked
const STANDS_OUT = 10; // times the usual distance from the years around
const MAX_STANDING_OUT = 3;
function catalogueAnomalies(iso3, metricKey) {
  const m = METRIC_BY_KEY.get(metricKey);
  if (!m || !m.fromCatalogue || iso3 === WORLD) return [];
  const pop = popStore.get(iso3);
  if (pop && pop.latest.value < MIN_POP_FOR_ANOMALIES) return [];
  const entry = store.get(m.dataKey) && store.get(m.dataKey).get(iso3);
  if (!entry) return [];
  const years = entry.points.map(({ year, value }) => ({ year, value, base: surroundingMedian(entry.byYear, year) })).filter(d => d.base !== null);
  if (years.length < 10) return [];
  const distance = d => Math.abs(d.value - d.base);
  const usual = Math.max(d3.median(years, distance), 0.02 * d3.median(entry.points, p => Math.abs(p.value)));
  const found = years.filter(d => distance(d) > 0 && distance(d) >= STANDS_OUT * usual && distance(d) >= 0.45 * Math.abs(d.base));
  if (found.length > MAX_STANDING_OUT) return [];
  return found.map(({ year, value, base }) => ({
    year, metrics: [metricKey],
    detail: `Unusual ${value > base ? "spike" : "drop"}: ${m.fmtShort(value)} vs ~${m.fmtShort(base)} in surrounding years`
  }));
}

function flagsFor(iso3, metricKey) {
  const cacheKey = `${iso3}|${metricKey}`;
  if (flagCache.has(cacheKey)) return flagCache.get(cacheKey);
  const byYear = new Map();
  const add = (year, explained, line) => {
    if (!byYear.has(year)) byYear.set(year, { year, explained: false, lines: [] });
    const f = byYear.get(year);
    f.explained = f.explained || explained;
    if (!f.lines.includes(line)) f.lines.push(line);
  };
  const countryAnoms = [...(anomalies.get(iso3) || []), ...catalogueAnomalies(iso3, metricKey)];

  // Listed local events: mark the years where the data reacts, else the start year
  (localEventsByCountry.get(iso3) || []).filter(ev => concerns(ev, metricKey)).forEach(ev => {
    const hits = [...new Set(countryAnoms
      .filter(a => a.year >= ev.start && a.year <= ev.endYear + 1)
      .map(a => a.year))];
    (hits.length ? hits : [ev.start]).forEach(y => add(y, true, eventLabel(ev)));
  });

  // Data anomalies for this metric, explained by an event where possible
  countryAnoms.filter(a => a.metrics.includes(metricKey)).forEach(a => {
    const loc = localEventsAt(iso3, a.year, 1);
    const glob = globalEventsAt(a.year, 1, metricKey);
    add(a.year, loc.length > 0 || glob.length > 0, a.detail);
    if (!loc.length && glob.length) add(a.year, true, glob[0].name);
    if (!loc.length && !glob.length) add(a.year, false, "No event on file for this year");
  });

  const out = [...byYear.values()].sort((a, b) => a.year - b.year);
  flagCache.set(cacheKey, out);
  return out;
}

// Event text for one country/metric/year (used by chart hover readouts)
function eventLinesAt(iso3, metricKey, year) {
  const lines = [];
  if (!eventsLocal) return lines;
  localEventsAt(iso3, year).filter(ev => concerns(ev, metricKey)).forEach(ev => lines.push(eventLabel(ev)));
  const flag = flagsFor(iso3, metricKey).find(f => f.year === year);
  if (flag) flag.lines.forEach(l => { if (!lines.includes(l)) lines.push(l); });
  return lines;
}
