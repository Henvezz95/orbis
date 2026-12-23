// =========================================================================
// VIEW STATE, COLOR SCALES & RANKS
// =========================================================================
let activeMetric = METRICS[0];
let viewYear = null; // null = each country's latest value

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
function recomputeRanks() {
  const rows = [];
  store.get(activeMetric.dataKey).forEach((_, iso3) => {
    if (iso3 === WORLD) return;
    const pt = pointAt(activeMetric, iso3, viewYear);
    if (pt) rows.push([iso3, pt.value]);
  });
  rows.sort((a, b) => b[1] - a[1]);
  rankInfo = { ranks: new Map(rows.map(([iso3], i) => [iso3, i + 1])), total: rows.length };
}

function getCountryFill(iso3) {
  const pt = pointAt(activeMetric, iso3, viewYear);
  if (!pt) return NO_DATA_FILL;
  return colorScales.get(activeMetric.dataKey)(pt.value);
}
