// =========================================================================
// DATA STATUS + OPTIONAL LIVE WORLD BANK REFRESH (per metric, on demand)
// =========================================================================
const statusEl = document.getElementById("data-status");
const statusLed = document.getElementById("status-led");
const statusText = document.getElementById("status-text");

function updateStatus() {
  const m = activeMetric;
  const st = liveState.get(m.dataKey);
  statusLed.classList.toggle("live", st === "live");
  statusLed.classList.toggle("pending", st === "pending");
  if (st === "live") statusText.textContent = m.liveLabel || "Live World Bank API";
  else if (st === "pending") statusText.textContent = `Syncing World Bank… ${percentText(m.dataKey)}`;
  else statusText.textContent = `Snapshot ${m.built || level.built || BUNDLE.meta.built}`;
  statusEl.title = `${m.label}: ${sourceOf(m).detail}` +
    (st === "live" ? "" : m.wbCode ? "\nEmbedded snapshot loads instantly; the World Bank API is queried in the background." : "\nEmbedded snapshot (no live API for this indicator).");
}

async function syncMetricLive(m) {
  const dk = m.dataKey;
  const wbCode = m.wbCode;
  if (!wbCode || liveState.has(dk)) return;
  liveState.set(dk, "pending");
  updateStatus();
  try {
    const url = `https://api.worldbank.org/v2/country/all/indicator/${wbCode}?format=json&per_page=20000&date=${FIRST_DATA_YEAR}:${LAST_DATA_YEAR}`;
    const json = JSON.parse(await download(url, "the World Bank", { key: dk, meter: worldBankMeter(), seconds: 12 }));
    if (!Array.isArray(json) || !Array.isArray(json[1])) throw new Error("Unexpected payload");

    const grouped = new Map();
    for (const row of json[1]) {
      const iso3 = row.countryiso3code;
      if (!iso3 || row.value === null || row.value === undefined || !countryNames.has(iso3) || GROUPS.has(iso3)) continue;
      const yr = parseInt(row.date, 10);
      if (isNaN(yr) || isProjection(wbCode, iso3, yr)) continue;
      if (!grouped.has(iso3)) grouped.set(iso3, []);
      grouped.get(iso3).push({ year: yr, value: Number(row.value) });
    }

    const map = store.get(dk);
    // The years that another source fills in (10_sources.js)
    fillsOf(m).forEach((fill, iso3) => {
      const [live, known] = [grouped.get(iso3), map.get(iso3)];
      if (!live || !known || isAllFilled(m, iso3)) return;
      const years = new Set(live.map(p => p.year));
      live.push(...known.points.filter(p => isFilled(fill, p.year) && !years.has(p.year)));
    });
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
      openWindows.forEach(state => whenNear(state, () => {
        if (state.metric.dataKey === dk) renderPopup(state, false);
        else updatePopupValues(state);
      }));
    } else {
      liveState.set(dk, "failed");
    }
  } catch (_) {
    // Silently stay on the embedded snapshot
    liveState.set(dk, "failed");
  } finally {
    arrived.delete(dk);
    updateStatus();
  }
}
