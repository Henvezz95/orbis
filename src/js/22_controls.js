// =========================================================================
// METRIC SWITCHER, LEGEND & TIMELINE
// =========================================================================
const legendTitleEl = document.getElementById("legend-title");
const legendUnitEl = document.getElementById("legend-unit");
const legendBarEl = document.getElementById("legend-bar");
const legendTicksEl = document.getElementById("legend-ticks");
const legendWorldEl = document.getElementById("legend-world");
const legendYearEl = document.getElementById("legend-year");
const legendSourceEl = document.getElementById("legend-source");
const legendMeasureEl = document.getElementById("legend-measure");
const legendEventEl = document.getElementById("legend-event");
const legendCoverageEl = document.getElementById("legend-coverage");
const legendCustomEl = document.getElementById("legend-custom");
const legendCustomCodeEl = document.getElementById("legend-custom-code");
document.getElementById("legend-custom-btn").addEventListener("click", () => openPicker());
buildMeasureGroup(document.getElementById("legend-measure-group"));
const tlRange = document.getElementById("tl-range");
const tlPlay = document.getElementById("tl-play");
const tlLatest = document.getElementById("tl-latest");

const tabsEl = document.getElementById("metric-tabs");
const tabByKey = new Map();
function buildMetricTabs() {
  tabsEl.innerHTML = "";
  tabByKey.clear();
  level.metrics.forEach((m, i) => {
    const b = document.createElement("button");
    b.className = "metric-tab" + (m.custom ? " custom-tab" : "");
    b.innerHTML = m.custom
      ? `<span class="kbd">${i + 1}</span>Custom: <b class="ct-name"></b><span class="caret" title="Choose another indicator">&#9662;</span>`
      : `${i < 9 ? `<span class="kbd">${i + 1}</span>` : ""}${m.tab}`;
    b.title = `${m.label} — ${m.unit} ${i < 9 ? ` (key ${i + 1})` : ""}`;
    b.addEventListener("click", (e) => {
      // Custom tab: first click activates it, a click on the active tab (or its caret) opens the picker
      if (m.custom && (activeMetric === m || e.target.closest(".caret"))) openPicker();
      else setMetric(m);
    });
    tabsEl.appendChild(b);
    tabByKey.set(m.key, b);
  });
  refreshCustomTab();
}

function refreshCustomTab() {
  const b = tabByKey.get("custom");
  if (!b) return;
  b.querySelector(".ct-name").textContent = customDef.label;
  b.title = `Custom: ${customDef.label} (${customDef.code}) — key 8. Click again to choose another indicator.`;
}
buildMetricTabs();

function renderLegend() {
  const m = activeMetric;
  const scale = colorScales.get(m.dataKey);
  const d0 = m.color.domain[0];
  const d1 = m.color.domain[m.color.domain.length - 1];
  legendTitleEl.textContent = m.label;
  legendUnitEl.textContent = m.unit;
  legendMeasureEl.classList.toggle("show", !!m.variants);
  legendCustomEl.classList.toggle("show", !!m.custom);
  legendCustomCodeEl.textContent = m.custom ? customDef.code : "";

  const stops = d3.range(0, 1.0001, 0.1).map(t => {
    const v = m.color.type === "log" ? d0 * Math.pow(d1 / d0, t) : d0 + (d1 - d0) * t;
    return `${scale(v)} ${(t * 100).toFixed(0)}%`;
  });
  legendBarEl.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;

  legendTicksEl.innerHTML = "";
  m.legendTicks.forEach(v => {
    const span = document.createElement("span");
    const p = legendPos(m, v);
    span.style.left = `${p * 100}%`;
    if (p < 0.06) span.className = "edge-left";
    else if (p > 0.94) span.className = "edge-right";
    span.textContent = m.fmtAxis(v);
    legendTicksEl.appendChild(span);
  });

  legendSourceEl.textContent = `Source: ${m.sourceText || BUNDLE.meta.sources[m.dataKey] || "—"}`;
  legendCoverageEl.textContent = m.custom || level.isRegions ? coverageText(m.dataKey) : "";
  renderLegendWorld();
  if (phone.on) renderPhoneBar();
}

// How complete the data is; "Latest" can mix years when countries report at different times
function coverageText(dataKey) {
  const latest = Array.from(store.get(dataKey).entries()).filter(([id]) => level.isPlace(id)).map(([, e]) => e.latest.year);
  const [first, last] = yearRange.get(dataKey);
  const oldest = Math.min(...latest);
  const range = oldest === last ? `all from ${last}` : `from ${oldest} to ${last}`;
  return `${latest.length} ${level.many} · ${first}–${last} · latest values ${range}`;
}

function renderLegendWorld() {
  const evs = eventsGlobal && viewYear !== null ? globalEventsAt(viewYear) : [];
  legendEventEl.innerHTML = evs.map(ev => `&#9632; ${viewYear}: ${ev.name}`).join("<br>");
  const m = activeMetric;
  const pt = pointAt(m, level.aggregate, viewYear);
  legendWorldEl.innerHTML = pt
    ? `${m.worldLabel} (${pt.year}): <strong>${m.fmt(pt.value)}</strong>`
    : m.worldLabel ? `${m.worldLabel}: n/a` : "";
}

function syncTimelineControls() {
  const [y0, y1] = yearRange.get(activeMetric.dataKey);
  tlRange.min = y0;
  tlRange.max = y1;
  tlRange.value = viewYear === null ? y1 : viewYear;
  legendYearEl.textContent = viewYear === null ? "Latest" : String(viewYear);
  tlLatest.classList.toggle("active", viewYear === null);
  tlLatest.textContent = phone.on && viewYear !== null ? `${viewYear} ×` : "Latest";
}

function refreshViews() {
  recomputeRanks();
  updateCountryFills();
  renderLegendWorld();
  syncTimelineControls();
  openWindows.forEach(state => {
    updatePopupValues(state);
    if (state.chart) state.chart.setMarker(viewYear);
  });
  if (searchInput.value.trim()) renderSearchDropdown(searchInput.value);
  if (lastHover && tooltipEl.style.display === "block") showTooltip(lastHover.event, lastHover.d);
  toolWindows.forEach(st => st.onYear && st.onYear());
}

function setViewYear(year) {
  if (year !== null) {
    const [y0, y1] = yearRange.get(activeMetric.dataKey);
    year = Math.max(y0, Math.min(y1, year));
  }
  viewYear = year;
  refreshViews();
}

function setMetric(m) {
  if (!m) return;
  activeMetric = m;
  tabByKey.forEach((b, key) => b.classList.toggle("active", key === m.key));
  if (viewYear !== null) {
    const [y0, y1] = yearRange.get(m.dataKey);
    viewYear = Math.max(y0, Math.min(y1, viewYear));
  }
  renderLegend();
  refreshViews();
  openWindows.forEach(state => setPopupMetric(state, m, true));
  toolWindows.forEach(st => st.onMetric && st.onMetric());
  updateStatus();
  syncMetricLive(m);
}

// Timeline playback
let playTimer = null;
function stopPlay() {
  clearInterval(playTimer);
  playTimer = null;
  tlPlay.innerHTML = "&#9654;";
  tlPlay.classList.remove("active");
  syncPlayButtons();
}
function togglePlay() {
  if (playTimer) {
    stopPlay();
    return;
  }
  const [y0, y1] = yearRange.get(activeMetric.dataKey);
  if (viewYear === null || viewYear >= y1) setViewYear(y0);
  tlPlay.innerHTML = "&#10074;&#10074;";
  tlPlay.classList.add("active");
  setTimeout(syncPlayButtons, 0);
  playTimer = setInterval(() => {
    const [, max] = yearRange.get(activeMetric.dataKey);
    if (viewYear === null || viewYear >= max) {
      stopPlay();
      return;
    }
    setViewYear(viewYear + 1);
  }, 320);
}

tlRange.addEventListener("input", () => {
  stopPlay();
  setViewYear(parseInt(tlRange.value, 10));
});
tlPlay.addEventListener("click", togglePlay);
tlLatest.addEventListener("click", () => {
  stopPlay();
  setViewYear(null);
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    closeHelp();
    closePicker();
    closePhonePanel();
    eventsPanel.classList.remove("open");
    toolsPanel.classList.remove("open");
    exportMenu.classList.remove("open");
    return;
  }
  if (e.target.closest("input, textarea, select")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === " ") {
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    togglePlay();
    return;
  }
  if (e.key === "?") { openHelp(); return; }
  if (e.key === "l" || e.key === "L") { stopPlay(); setViewYear(null); return; }
  if (e.key === "b" || e.key === "B") { openBubbleChart(); return; }
  if (e.key === "e" || e.key === "E") { toggleLevel(); return; }
  if (e.key === "r" || e.key === "R") { openRankings(); return; }
  if (/^[1-9]$/.test(e.key)) {
    const m = level.metrics[parseInt(e.key, 10) - 1];
    if (m) setMetric(m);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    stopPlay();
    const [, y1] = yearRange.get(activeMetric.dataKey);
    const base = viewYear === null ? y1 : viewYear;
    setViewYear(base + (e.key === "ArrowRight" ? 1 : -1));
  }
});
