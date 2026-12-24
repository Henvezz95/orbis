// =========================================================================
// PHONE LAYOUT — the globe fills the screen; charts live in a sheet below it
//     The same windows, charts and data as on larger screens: this file only moves
//     the chart windows into the sheet (34), and adds the top row and the year strip.
//     Holding a chart to merge or move it is in 35, menus and options in 36.
//     Tablets: this layout up to 999 px of width, with two charts side by side; from
//     1000 px the one for computers, with larger buttons (src/css/17_touch.css).
// =========================================================================
const phoneQuery = window.matchMedia("(max-width: 720px), (max-width: 999px) and (pointer: coarse), (max-height: 500px) and (pointer: coarse)");
const touchQuery = window.matchMedia("(pointer: coarse)");
const WIDE_FROM = 700; // px; from here two charts fit side by side in the sheet
const phTop = byId("ph-top");
const phStrip = byId("ph-strip");
const phLegend = byId("ph-legend");
const phHint = byId("ph-hint");
const legendCard = byId("legend-card");
const timelineEl = byId("timeline");
const timelineHome = { parent: timelineEl.parentNode, next: timelineEl.nextSibling };
const popupsHome = { parent: popupsLayer.parentNode, next: popupsLayer.nextSibling };

const stageSize = () => ({ w: stageEl.clientWidth || window.innerWidth, h: stageEl.clientHeight || window.innerHeight });

// Phone held sideways: an open chart takes the whole screen
function isSideways() {
  const { w, h } = stageSize();
  return phone.on && w > h && h < 520;
}

function phoneGlobeFrame(visible) {
  const { w, h } = stageSize();
  const covered = isSideways() ? Math.min(visible, PEEK_HEIGHT) : visible;
  const top = phTop.offsetTop + phTop.offsetHeight + 6;
  const bottom = h - covered - phStrip.offsetHeight - 14;
  const free = Math.max(0, bottom - top);
  return { cx: w / 2, cy: top + free / 2, free, scale: Math.max(56, Math.min(w * 0.46, free * 0.485)) };
}

// ---- Top row and colour scale ----
function renderPhoneBar() {
  const m = activeMetric;
  byId("ph-level-name").textContent = level.shortName;
  phTop.classList.toggle("inner", level.isRegions);
  const measure = m.variants && gdpMeasure !== "nominal" ? ` · ${GDP_MEASURES.find(x => x.id === gdpMeasure).label}` : "";
  byId("ph-metric-name").textContent = `${m.tab}${measure}`;

  // Gradient between the first and last labelled values
  const [lo, hi] = [m.legendTicks[0], m.legendTicks[m.legendTicks.length - 1]];
  const scale = colorScales.get(m.dataKey);
  const stops = d3.range(0, 1.01, 0.125).map(t => scale(m.color.type === "log" ? lo * (hi / lo) ** t : lo + (hi - lo) * t));
  const [first, bar, last] = phLegend.children;
  first.textContent = m.fmtAxis(lo);
  last.textContent = m.fmtAxis(hi);
  bar.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;
  renderPhoneHint();
}

let hintDone = false; // the hint goes away for good with the first chart
function renderPhoneHint() {
  phHint.textContent = `Tap a ${level.one} to see its chart`;
  phHint.classList.toggle("show", phone.on && !hintDone);
}

function setLegendCard(open) {
  legendCard.classList.toggle("open", open);
}
phLegend.addEventListener("click", () => setLegendCard(!legendCard.classList.contains("open")));
document.addEventListener("pointerdown", e => {
  if (!e.target.closest("#legend-card, #ph-legend")) setLegendCard(false);
});

// ---- Places on the globe ----
const placeName = id => countryNames.get(id) || id;

function pickPlaceOnPhone(iso3) {
  if (!hasAnyData(iso3)) {
    const f = worldFeatures.find(x => x.properties.iso3 === iso3);
    showToast(`${countryNames.get(iso3) || (f ? f.properties.displayName : iso3)}: ${(level.noDataText || "no data available").toLowerCase()}`);
    return;
  }
  const target = phone.compareWith;
  if (target) {
    addPlaceToChart(target, iso3);
  } else {
    openCountryWindow(iso3);
  }
  focusLater(iso3, true);
}

function addPlaceToChart(state, iso3) {
  closePhonePanel();
  if (state.countries.includes(iso3)) showToast(`${placeName(iso3)} is already in this chart`);
  else addCountryToWindow(state, iso3);
  if (openWindows.has(state.id)) showWindow(state.el);
}

// Fingers are wide: a tap in the sea next to a small island or country counts for it
const SMALL_PLACE = 22; // px across on screen
const TAP_REACH = 12;
svg.on("click.phone", event => {
  if (!(phone.on || event.pointerType === "touch") || wasDragged || event.target.closest(".country-path, .neighbour-path")) return;
  const [x, y] = d3.pointer(event, svg.node());
  let best = null;
  placePaths().each(d => {
    const id = d.properties.iso3;
    const [[x0, y0], [x1, y1]] = pathGen.bounds(d);
    if (!Number.isFinite(x0) || Math.max(x1 - x0, y1 - y0) > SMALL_PLACE || !hasAnyData(id)) return;
    const distance = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    if (distance < TAP_REACH && (!best || distance < best.distance)) best = { id, distance };
  });
  if (best) pickPlace(event, best.id);
});

const isInFrontOfGlobe = lonLat => {
  const [lon, lat] = projection.rotate();
  return d3.geoDistance(lonLat, [-lon, -lat]) < 1.45;
};

// Rotating to a country waits until the sheet has settled, so the two movements do not fight
let pendingFocus = null; // { iso3, onlyIfHidden }
let focusNow = false;
function phoneReadyToFocus(iso3) {
  if (focusNow) return true;
  focusLater(iso3, false);
  return false;
}

function focusLater(iso3, onlyIfHidden) {
  pendingFocus = { iso3, onlyIfHidden };
  setTimeout(runPendingFocus, 40);
}

function runPendingFocus() {
  if (!pendingFocus || phone.moving) return; // settleSheet() calls again
  const { iso3, onlyIfHidden } = pendingFocus;
  pendingFocus = null;
  if (onlyIfHidden && isPlaceVisible(iso3)) return;
  focusNow = true;
  focusCountry(iso3);
  focusNow = false;
}

function isPlaceVisible(iso3) {
  const anchor = countryAnchor.get(iso3);
  if (!anchor || !isInFrontOfGlobe(anchor)) return false;
  const { w, h } = stageSize();
  const [x, y] = projection(anchor);
  return x > 14 && x < w - 14 && y > phTop.offsetTop + phTop.offsetHeight && y < h - phone.visible - phStrip.offsetHeight - 14;
}

// ---- Entering and leaving the phone layout (screen turned, window resized) ----
function rerenderCharts() {
  openWindows.forEach(st => renderPopup(st, false));
  toolWindows.forEach(st => st.render());
}

function updatePhoneMode() {
  const on = phoneQuery.matches;
  document.documentElement.classList.toggle("touch", touchQuery.matches && !on);
  if (on === phone.on) {
    if (on) layoutPhone();
    return;
  }
  phone.on = on;
  document.documentElement.classList.toggle("phone", on);
  closePhonePanel();
  setLegendCard(false);
  openWindows.forEach(st => st.closeAddBar());
  if (on) {
    phSheet.append(popupsLayer);
    phStrip.prepend(timelineEl);
    phone.sheet = sheetCards().length ? "open" : "none";
    if (sheetCards().length) hintDone = true;
    renderPhoneBar();
    updateCarousel();
    layoutPhone();
  } else {
    popupsHome.parent.insertBefore(popupsLayer, popupsHome.next);
    timelineHome.parent.insertBefore(timelineEl, timelineHome.next);
    phone.moving = false;
    phone.wide = false;
    document.documentElement.classList.remove("wide");
    clearGlobePreview();
    stageEl.classList.remove("sideways", "sheet-moving");
  }
  syncTimelineControls();
  rerenderCharts();
}
