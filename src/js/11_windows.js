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
let topZ = 700;
let cascadeIndex = 0;
let chartUid = 0;
let windowUid = 0;

function seriesColor(state, iso3) {
  return state.colorOf.get(iso3) || SERIES_COLORS[0];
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

function computePopupPosition(preferredSide) {
  const stageW = stageEl.clientWidth || window.innerWidth;
  const stageH = stageEl.clientHeight || (window.innerHeight - 80);
  const winW = stageW < 720 ? 300 : 348;
  const winH = 330;

  if (preferredSide === "left") {
    return { x: 18, y: 20 };
  }
  if (preferredSide === "right") {
    return { x: Math.max(18, stageW - winW - 18), y: 20 };
  }

  // Alternate left and right columns neatly around the globe
  const idx = cascadeIndex++;
  const isRight = idx % 2 === 1;
  const slot = Math.floor(idx / 2) % 3;
  const x = isRight
    ? Math.max(18, stageW - winW - 22 - slot * 16)
    : 22 + slot * 16;
  const y = Math.min(stageH - winH - 24, 24 + slot * 46);
  return { x, y: Math.max(14, y) };
}
