// =========================================================================
// THE BAR (place, indicator, shortcuts), LEGEND & TIMELINE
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
buildMeasureGroup(document.getElementById("legend-measure-group"));
const tlRange = document.getElementById("tl-range");
const tlPlay = document.getElementById("tl-play");
const tlLatest = document.getElementById("tl-latest");

// ---- The bar: where, what, and the starred indicators as shortcuts ----
const placeBtn = byId("btn-place");
const indicatorBtn = byId("btn-indicator");
const starBtn = byId("btn-star");
const tabsEl = byId("metric-tabs");
placeBtn.addEventListener("click", () => openPlaceList());
indicatorBtn.addEventListener("click", () => openIndicatorList());
starBtn.addEventListener("click", () => toggleStar(activeMetric.key));
byId("place-back").addEventListener("click", () => setLevel("countries"));

function renderBar() {
  placeBtn.firstElementChild.textContent = level.name;
  byId("place-trail").classList.toggle("show", level.isRegions);
  indicatorBtn.firstElementChild.textContent = activeMetric.label;
  indicatorBtn.title = `${activeMetric.label} (${activeMetric.unit}). Click to choose another indicator`;
  setStarLook(starBtn, isStarred(activeMetric.key));

  tabsEl.innerHTML = "";
  starredEntries().forEach((d, i) => {
    const tab = makeEl("button", `metric-tab${d.key === activeMetric.key ? " active" : ""}`, d.tab || shorten(d.name, 24));
    if (i < 9) tab.prepend(makeEl("span", "kbd", String(i + 1)));
    tab.title = `${d.name} — ${d.note}${i < 9 ? ` (key ${i + 1})` : ""}`;
    tab.addEventListener("click", () => showIndicator(d.key));
    tabsEl.append(tab);
  });
  if (phone.on) renderPhoneBar();
}

function setStarLook(button, on) {
  button.textContent = on ? "★" : "☆";
  button.classList.toggle("on", on);
  button.setAttribute("aria-pressed", String(on));
  button.title = on ? "Starred: a shortcut in the bar and a value in every chart. Click to remove" : "Star it: adds a shortcut to the bar and a value to every chart";
}

function renderLegend() {
  const m = activeMetric;
  const scale = colorScales.get(m.dataKey);
  const d0 = m.color.domain[0];
  const d1 = m.color.domain[m.color.domain.length - 1];
  legendTitleEl.textContent = m.label;
  legendUnitEl.textContent = m.unit;
  legendMeasureEl.classList.toggle("show", !!m.variants);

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

  showSources(legendSourceEl, [m], true);
  legendCoverageEl.textContent = m.fromCatalogue || level.isRegions ? coverageText(m.dataKey) : "";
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

function refreshGlobe() {
  recomputeRanks();
  updateCountryFills();
  renderLegendWorld();
  syncTimelineControls();
  if (searchResults.classList.contains("open")) renderSearch(searchResults, searchInput.value, closeSearch);
  if (lastHover && tooltipEl.style.display === "block") showTooltip(lastHover.event, lastHover.shape, lastHover.area);
}

// Another year, or newer values: the charts keep their curves
function refreshViews() {
  refreshGlobe();
  openWindows.forEach(state => whenNear(state, () => {
    updatePopupValues(state);
    if (state.chart) state.chart.setMarker(viewYear);
  }));
  toolWindows.forEach(st => st.onYear && whenNear(st, st.onYear));
}

// Another indicator or level
function redrawTools() {
  toolWindows.forEach(st => st.onMetric && whenNear(st, st.onMetric));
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
  renderBar();
  if (viewYear !== null) {
    const [y0, y1] = yearRange.get(m.dataKey);
    viewYear = Math.max(y0, Math.min(y1, viewYear));
  }
  renderLegend();
  refreshGlobe();
  openWindows.forEach(state => setPopupMetric(state, m, true));
  redrawTools();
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
    closeLists();
    closeMenus();
    exportMenu.classList.remove("open");
    layoutMenu.classList.remove("open");
    closeDataNotes();
    closeVideo();
    return;
  }
  if (e.target.closest("input, textarea, select")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.shiftKey && e.key in DOCK_KEYS && !phone.on) {
    e.preventDefault();
    dockWithKey(e.key);
    return;
  }
  if (e.key === " ") {
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    togglePlay();
    return;
  }
  if (e.key === "?") { openHelp(); return; }
  if (e.key === "l" || e.key === "L") { stopPlay(); setViewYear(null); return; }
  if (e.key === "b" || e.key === "B") { openBubbleChart(); return; }
  if (e.key === "e" || e.key === "E") { toggleLevel("regions"); return; }
  if (e.key === "w" || e.key === "W") { toggleLevel("oecd"); return; }
  if (e.key === "r" || e.key === "R") { openRankings(); return; }
  if ((e.key === "a" || e.key === "A") && !phone.on) { toggleArrange(); return; }
  if (e.key === "i" || e.key === "I") { e.preventDefault(); openIndicatorList(); return; }
  if (e.key === "/") { e.preventDefault(); ACTIONS.place(); return; }
  if (/^[1-9]$/.test(e.key)) {
    const key = starredKeys()[parseInt(e.key, 10) - 1];
    if (key) showIndicator(key);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    stopPlay();
    const [, y1] = yearRange.get(activeMetric.dataKey);
    const base = viewYear === null ? y1 : viewYear;
    setViewYear(base + (e.key === "ArrowRight" ? 1 : -1));
  }
});
