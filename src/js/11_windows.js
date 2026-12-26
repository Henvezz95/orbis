// =========================================================================
// CHART WINDOWS — single country or multi-country comparison
//    state = { id, el, countries: [iso3...], colorOf, metric, modes, highlight, ... }
//    Add countries with the "+" button, Shift+click on the globe, or by dragging
//    one window's header onto another (merge).
// =========================================================================
const popupsLayer = document.getElementById("popups-layer");
const openWindows = new Map(); // windowId -> state
const MAX_COMPARE = 8;
const SERIES_COLORS = ["#b81d18", "#2f62a8", "#1c7c54", "#d17a00", "#6b3fa0", "#0f8b8d", "#c2185b", "#6d4c41"];
const SERIES_COLORS_DARK = ["#f0625c", "#6ea3ec", "#3fb985", "#f0a13a", "#b08be6", "#35bfc1", "#f06a9b", "#c09a8a"]; // the same, lighter
let topZ = 700;
let cascadeIndex = 0;
let chartUid = 0;
let windowUid = 0;

function seriesColor(state, iso3, forPicture = false) {
  const color = state.colorOf.get(iso3) || SERIES_COLORS[0];
  return isDark() && !forPicture ? SERIES_COLORS_DARK[SERIES_COLORS.indexOf(color)] : color;
}

function assignColor(state, iso3) {
  const used = new Set(state.colorOf.values());
  const color = SERIES_COLORS.find(c => !used.has(c)) || SERIES_COLORS[state.colorOf.size % SERIES_COLORS.length];
  state.colorOf.set(iso3, color);
}

function bringToFront(winEl) {
  topZ += 1;
  winEl.style.zIndex = topZ;
}

// Bring a window to the user's attention: on top, or on phones into view in the sheet
function showWindow(winEl) {
  bringToFront(winEl);
  if (phone.on) revealCard(winEl);
}

function frontWindow() {
  let best = null;
  openWindows.forEach(st => {
    if (!best || (+st.el.style.zIndex || 0) > (+best.el.style.zIndex || 0)) best = st;
  });
  return best;
}

function findSingleWindow(iso3) {
  for (const st of openWindows.values()) {
    if (st.countries.length === 1 && st.countries[0] === iso3) return st;
  }
  return null;
}

// Charts are lower on low screens, so that the ones on the left stay above the legend
const CHART_H = 182;
function fitDefaultCharts() {
  if (phone.on) return;
  // The rest of a chart window; on low touch screens without the GDP switch (17_touch.css)
  const chrome = !touchQuery.matches ? 200 : window.innerHeight > 700 ? 262 : 222;
  const room = stageEl.clientHeight - legendCard.offsetHeight - 48 - chrome;
  stageEl.style.setProperty("--chart-h", `${Math.max(116, Math.min(CHART_H, room))}px`);
}

function computePopupPosition(preferredSide) {
  // In the space left by docked windows, if any
  const area = freeArea || { x: 0, y: 0, w: stageEl.clientWidth || window.innerWidth, h: stageEl.clientHeight || (window.innerHeight - 80) };
  const inArea = (x, y) => ({ x: area.x + Math.max(14, x), y: area.y + Math.max(14, y) });
  const winW = 348;
  const winH = 330;

  if (preferredSide === "left") {
    return inArea(18, 20);
  }
  if (preferredSide === "right") {
    return inArea(area.w - winW - 18, 20);
  }

  // Alternate left and right columns neatly around the globe
  const idx = cascadeIndex++;
  const isRight = idx % 2 === 1;
  const slot = Math.floor(idx / 2) % 3;
  return inArea(
    isRight ? area.w - winW - 22 - slot * 16 : 22 + slot * 16,
    Math.min(area.h - winH - 24, 24 + slot * 46)
  );
}
