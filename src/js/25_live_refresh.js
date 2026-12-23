// =========================================================================
// DATA STATUS + OPTIONAL LIVE WORLD BANK REFRESH (per metric, on demand)
// =========================================================================
const statusEl = document.getElementById("data-status");
const statusLed = document.getElementById("status-led");
const statusText = document.getElementById("status-text");
const liveState = new Map(); // metricKey -> "pending" | "live" | "failed"

function updateStatus() {
  const m = activeMetric;
  const st = liveState.get(m.dataKey);
  statusLed.classList.toggle("live", st === "live");
  statusLed.classList.toggle("pending", st === "pending");
  if (st === "live") statusText.textContent = m.liveLabel || "Live World Bank API";
  else if (st === "pending") statusText.textContent = "Syncing World Bank…";
  else statusText.textContent = `Snapshot ${level.built || BUNDLE.meta.built}`;
  statusEl.title = `${m.label}: ${m.sourceText || BUNDLE.meta.sources[m.dataKey] || ""}` +
    (st === "live" ? "" : m.wbCode ? "\nEmbedded snapshot loads instantly; the World Bank API is queried in the background." : "\nEmbedded snapshot (no live API for this indicator).");
}

async function syncMetricLive(m) {
  const dk = m.dataKey;
  const wbCode = m.wbCode;
  if (!wbCode || liveState.has(dk)) return;
  liveState.set(dk, "pending");
  updateStatus();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const url = `https://api.worldbank.org/v2/country/all/indicator/${wbCode}?format=json&per_page=20000&date=${FIRST_DATA_YEAR}:${LAST_DATA_YEAR}`;
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (!Array.isArray(json) || !Array.isArray(json[1])) throw new Error("Unexpected payload");

    const grouped = new Map();
    for (const row of json[1]) {
      const iso3 = row.countryiso3code;
      if (!iso3 || row.value === null || row.value === undefined || !countryNames.has(iso3)) continue;
      const yr = parseInt(row.date, 10);
      if (isNaN(yr)) continue;
      if (!grouped.has(iso3)) grouped.set(iso3, []);
      grouped.get(iso3).push({ year: yr, value: Number(row.value) });
    }

    const map = store.get(dk);
    let updated = 0;
    grouped.forEach((pts, iso3) => {
      if (pts.length < 5) return;
      const entry = buildEntry(iso3, pts, "live");
      const old = map.get(iso3);
      // Never replace a series with one that ends earlier
      if (entry && (!old || entry.latest.year >= old.latest.year)) {
        map.set(iso3, entry);
        updated++;
      }
    });

    if (updated > 50) {
      liveState.set(dk, "live");
      recomputeYearRange(dk);
      extentCache.delete(dk);
      if (activeMetric.dataKey === dk) {
        renderLegend();
        refreshViews();
      }
      openWindows.forEach(state => {
        updatePopupValues(state);
        if (state.metric.dataKey === dk) renderChart(state, false);
      });
    } else {
      liveState.set(dk, "failed");
    }
  } catch (_) {
    // Silently stay on the embedded snapshot
    liveState.set(dk, "failed");
  } finally {
    clearTimeout(timeoutId);
    updateStatus();
  }
}
