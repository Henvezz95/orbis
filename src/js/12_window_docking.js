// =========================================================================
// WINDOW DOCKING — charts that fill half, a quarter or all of the stage (not on phones)
//     state.dock = { x0, y0, x1, y1 }, in shares of the stage, or null while floating.
//     Dock by dragging a window to an edge or a corner, from its layout button, or with
//     Shift + arrow keys. The globe and the legend move to the largest free space.
//     "Arrange the charts" docks all of them side by side, and keeps doing so.
// =========================================================================
const DOCK_GAP = 10;          // px around docked windows
const DOCK_MIN_H = 200;       // px; the smallest width is MIN_WIN_W
const DOCKS = {
  full: [0, 0, 1, 1],
  left: [0, 0, 0.5, 1], right: [0.5, 0, 1, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 1],
  nw: [0, 0, 0.5, 0.5], ne: [0.5, 0, 1, 0.5], sw: [0, 0.5, 0.5, 1], se: [0.5, 0.5, 1, 1],
  third1: [0, 0, 1 / 3, 1], third2: [1 / 3, 0, 2 / 3, 1], third3: [2 / 3, 0, 1, 1]
};
let autoArrange = false;

const dockOf = ([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 });
const allWindows = () => [...openWindows.values(), ...toolWindows.values()];
const dockedWindows = () => allWindows().filter(st => st.dock);
const dockName = dock => Object.keys(DOCKS).find(name => dock && Object.values(dock).every((v, i) => Math.abs(v - DOCKS[name][i]) < 0.01));

// ---- Placing the docked windows, then the globe and the legend in what is left ----
function layoutDocks({ animate = true, rerender = true } = {}) {
  if (phone.on) return;
  const { clientWidth: W, clientHeight: H } = stageEl;
  const docked = dockedWindows();
  docked.forEach(st => {
    const { x0, y0, x1, y1 } = st.dock;
    // A full gap at the sides of the stage, half of it between two windows
    const inset = (share, size) => (share < 0.001 ? DOCK_GAP : share > 0.999 ? size - DOCK_GAP : share * size);
    const [left, top] = [inset(x0, W) + (x0 > 0.001 ? DOCK_GAP / 2 : 0), inset(y0, H) + (y0 > 0.001 ? DOCK_GAP / 2 : 0)];
    const [right, bottom] = [inset(x1, W) - (x1 < 0.999 ? DOCK_GAP / 2 : 0), inset(y1, H) - (y1 < 0.999 ? DOCK_GAP / 2 : 0)];
    st.el.classList.add("docked");
    Object.assign(st.el.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    st.chartBox.style.height = "";
    if (rerender) scheduleChartRerender(st);
  });

  const free = docked.length ? largestFreeArea(docked.map(st => st.dock), W, H) : null;
  stageEl.classList.toggle("has-docks", docked.length > 0);
  stageEl.style.setProperty("--legend-left", `${free ? free.x + 14 : 14}px`);
  stageEl.style.setProperty("--legend-bottom", `${free ? H - free.y - free.h + 14 : 14}px`);
  freeArea = free;
  globeArea = free && areaBesideLegend(free);
  if (animate) {
    glideGlobe();
  } else {
    globeGlide++; // stops the one in progress
    fitGlobe();
  }
}

// The empty rectangle where the globe can be largest, in px
function largestFreeArea(docks, W, H) {
  const lines = (a, b) => Array.from(new Set([0, 1, ...docks.flatMap(d => [d[a], d[b]])])).sort((p, q) => p - q);
  const [xs, ys] = [lines("x0", "x1"), lines("y0", "y1")];
  let best = null;
  xs.forEach((x0, i) => xs.slice(i + 1).forEach(x1 => ys.forEach((y0, j) => ys.slice(j + 1).forEach(y1 => {
    if (docks.some(d => d.x0 < x1 - 0.001 && d.x1 > x0 + 0.001 && d.y0 < y1 - 0.001 && d.y1 > y0 + 0.001)) return;
    const area = { x: x0 * W, y: y0 * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
    area.score = Math.min(area.w, area.h) + 0.001 * Math.max(area.w, area.h);
    if (!best || area.score > best.score) best = area;
  }))));
  return best && best.score > 140 ? best : null;
}

// The legend sits in the lower left corner of the free area: next to it or above it, whichever
// leaves more room, unless the globe hardly touches it
function areaBesideLegend(area) {
  const w = legendCard.offsetWidth + 14;
  const h = legendCard.offsetHeight + 14;
  const radius = Math.min(area.w, area.h) * GLOBE_SHARE;
  const [dx, dy] = [Math.max(0, area.w / 2 - w), Math.max(0, area.h / 2 - h)];
  if (Math.hypot(dx, dy) > radius * 0.92) return area;
  const beside = { x: area.x + w, y: area.y, w: area.w - w, h: area.h };
  const above = { x: area.x, y: area.y, w: area.w, h: area.h - h };
  return Math.min(beside.w, beside.h) > Math.min(above.w, above.h) ? beside : above;
}

// Move the globe to its new place without stopping a flight to another country
let globeGlide = 0;
function glideGlobe() {
  const glide = ++globeGlide;
  const [x0, y0] = projection.translate();
  const from = { cx: x0, cy: y0, scale: baseScale };
  const to = globeFrame();
  if (Math.hypot(to.cx - from.cx, to.cy - from.cy) + Math.abs(to.scale - from.scale) < 1) return;
  const mix = d3.interpolateObject(from, { cx: to.cx, cy: to.cy, scale: to.scale });
  const duration = reducedMotion.matches ? 0 : 280;
  let start = null;
  requestAnimationFrame(function step(now) {
    if (glide !== globeGlide || phone.on) return;
    start = start ?? now;
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    placeGlobe(mix(d3.easeCubicOut(t)));
    redrawGlobe();
    if (t < 1) requestAnimationFrame(step);
  });
}

// ---- Docking and floating again ----
function setDock(state, dock) {
  if (!state.dock) {
    const { left, top, width } = state.el.style;
    state.floating = { left, top, width, chartH: state.chartBox.style.height };
  }
  state.dock = dock;
}

// Halves and quarters meet the windows already docked, wherever the line between them was moved
function meetNeighbours(state, dock) {
  const others = dockedWindows().filter(st => st !== state);
  const meet = axis => {
    const lines = others.flatMap(st => [st.dock[`${axis}0`], st.dock[`${axis}1`]]).filter(v => v > 0.2 && v < 0.8);
    const line = d3.least(lines, v => Math.abs(v - 0.5));
    if (line === undefined) return;
    [`${axis}0`, `${axis}1`].forEach(edge => { if (dock[edge] === 0.5) dock[edge] = line; });
  };
  meet("x");
  meet("y");
  return dock;
}

function dockWindow(state, dock) {
  setDock(state, meetNeighbours(state, dock));
  bringToFront(state.el);
  autoArrange = false;
  layoutDocks();
  syncArrangeButton();
}

// Back to the size it had before; the caller may put it somewhere else
function floatWindow(state, { relayout = true } = {}) {
  if (!state.dock) return;
  const { left, top, width, chartH } = state.floating || {};
  state.dock = null;
  state.el.classList.remove("docked");
  Object.assign(state.el.style, { left, top, width: width || "", height: "" });
  state.chartBox.style.height = chartH || "";
  autoArrange = false;
  scheduleChartRerender(state);
  if (relayout) layoutDocks();
  syncArrangeButton();
}

// ---- Dragging to an edge or a corner ----
const dockPreview = byId("dock-preview");
function dockZoneAt(clientX, clientY, isTouch) {
  const r = stageEl.getBoundingClientRect();
  const [x, y] = [clientX - r.left, clientY - r.top];
  const reach = isTouch ? 34 : 20;
  const [cornerW, cornerH] = [Math.min(150, r.width * 0.14), Math.min(150, r.height * 0.22)];
  const side = x < reach ? "w" : x > r.width - reach ? "e" : "";
  const end = y < 8 ? "n" : y > r.height - reach ? "s" : "";
  if (side) return y < cornerH ? `n${side}` : y > r.height - cornerH ? `s${side}` : side === "w" ? "left" : "right";
  if (!end) return null;
  if (x < cornerW) return `${end}w`;
  if (x > r.width - cornerW) return `${end}e`;
  return end === "n" ? "full" : "bottom";
}

function showDockPreview(zone) {
  dockPreview.classList.toggle("show", !!zone);
  if (!zone) return;
  const [x0, y0, x1, y1] = DOCKS[zone];
  Object.assign(dockPreview.style, {
    left: `calc(${x0 * 100}% + 6px)`, top: `calc(${y0 * 100}% + 6px)`,
    width: `calc(${(x1 - x0) * 100}% - 12px)`, height: `calc(${(y1 - y0) * 100}% - 12px)`
  });
}

// ---- Resizing docked windows: the line between them moves, with every window along it ----
function dragDockLines(state, dir, event) {
  const { clientWidth: W, clientHeight: H } = stageEl;
  const lines = [["e", "x1", W], ["w", "x0", W], ["s", "y1", H], ["n", "y0", H]]
    .filter(([side, edge]) => dir.includes(side) && state.dock[edge] > 0.001 && state.dock[edge] < 0.999)
    .map(([, edge, size]) => {
      const axis = edge[0];
      const at = state.dock[edge];
      const smallest = (axis === "x" ? MIN_WIN_W : DOCK_MIN_H) / size;
      const ending = dockedWindows().filter(st => Math.abs(st.dock[`${axis}1`] - at) < 0.004);
      const starting = dockedWindows().filter(st => Math.abs(st.dock[`${axis}0`] - at) < 0.004);
      return {
        axis, at, size, ending, starting,
        lo: Math.max(0, ...ending.map(st => st.dock[`${axis}0`] + smallest)),
        hi: Math.min(1, ...starting.map(st => st.dock[`${axis}1`] - smallest))
      };
    });
  if (!lines.length) return null;
  return e => {
    lines.forEach(({ axis, at, size, ending, starting, lo, hi }) => {
      const moved = axis === "x" ? e.clientX - event.clientX : e.clientY - event.clientY;
      const share = Math.max(lo, Math.min(hi, at + moved / size));
      ending.forEach(st => { st.dock[`${axis}1`] = share; });
      starting.forEach(st => { st.dock[`${axis}0`] = share; });
    });
    layoutDocks({ animate: false });
    scheduleRedraw();
  };
}

// ---- All charts side by side, with the globe in the remaining space ----
function arrangeCharts() {
  const list = allWindows();
  const n = list.length;
  if (!n) return;
  const { clientWidth: W, clientHeight: H } = stageEl;
  const upright = W < H;
  // Rows and columns of charts, and the share of the stage they take next to the globe
  let [columns, rows, share] = n === 1 ? [1, 1, 0.5]
    : n === 2 ? [1, 2, 0.44]
      : n <= 4 ? [2, 2, 0.62]
        : n <= 6 ? [2, 3, 0.64]
          : [3, Math.ceil(n / 3), 0.75];
  if (upright) [columns, rows, share] = [n === 1 ? 1 : Math.min(n, Math.floor(W / 330)), 0, n <= 2 ? 0.46 : 0.62];
  else if (H / rows < 240) [columns, rows] = [Math.min(3, Math.ceil(n / 2)), 0];
  if (!rows) rows = Math.ceil(n / columns);
  if (!upright) share = Math.min(1, Math.max(share, (columns * (MIN_WIN_W + DOCK_GAP)) / W));
  list.forEach((st, i) => {
    const row = Math.floor(i / columns);
    const inRow = row === rows - 1 ? n - row * columns : columns; // the last row may have fewer, wider ones
    const column = i - row * columns;
    const across = [column / inRow, (column + 1) / inRow];
    const down = [row / rows, (row + 1) / rows];
    const [x, y] = upright ? [across, down.map(v => 1 - share + v * share)] : [across.map(v => 1 - share + v * share), down];
    setDock(st, { x0: x[0], y0: y[0], x1: x[1], y1: y[1] });
  });
  autoArrange = true;
  layoutDocks();
  syncArrangeButton();
}

function toggleArrange() {
  toastEl.classList.remove("show"); // the suggestion to do this
  if (autoArrange) {
    autoArrange = false;
    dockedWindows().forEach(st => floatWindow(st, { relayout: false }));
    updateDocks();
  } else if (allWindows().length) {
    arrangeCharts();
  } else {
    showToast("Open a chart first");
  }
}

// Once per visit, when other charts are still floating around a docked one
let arrangingSuggested = false;
function suggestArranging() {
  if (arrangingSuggested || allWindows().every(st => st.dock)) return;
  arrangingSuggested = true;
  showToast("Other charts are still floating", { label: "Arrange all", run: arrangeCharts });
}

function syncArrangeButton() {
  const [title, hint] = autoArrange
    ? ["Let the charts float", "Each one goes back to where it was"]
    : ["Arrange the charts", "All side by side, with the globe in the remaining space. New charts join them"];
  const item = byId("menu-arrange");
  item.firstElementChild.textContent = title;
  item.lastElementChild.textContent = hint;
}

// Called whenever a window appears or disappears, and when the list of places changes
function updateDocks() {
  if (autoArrange && allWindows().length) {
    arrangeCharts();
  } else {
    layoutDocks();
    syncArrangeButton();
  }
}

// ---- The layout button of a window: small pictures of the stage, each part a button ----
const LAYOUT_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12v10H2zM8 3v10M8 8h6"/></svg>`;
const DOCK_LABELS = {
  full: "Full screen", left: "Left half", right: "Right half", top: "Top half", bottom: "Bottom half",
  nw: "Top left quarter", ne: "Top right quarter", sw: "Bottom left quarter", se: "Bottom right quarter",
  third1: "Left third", third2: "Middle third", third3: "Right third"
};
const layoutMenu = byId("layout-menu");
function openLayoutMenu(state, button) {
  const pictures = [["left", "right"], ["nw", "ne", "sw", "se"], ["top", "bottom"], ["full"]];
  if (stageEl.clientWidth >= 1500) pictures.splice(3, 0, ["third1", "third2", "third3"]);
  const current = dockName(state.dock);
  const choose = action => () => {
    layoutMenu.classList.remove("open");
    action();
  };
  const grid = makeEl("div", "lm-pictures");
  pictures.forEach(names => {
    const picture = makeEl("div", "lm-picture");
    names.forEach(name => {
      const [x0, y0, x1, y1] = DOCKS[name];
      const part = makeEl("button", name === current ? "active" : "");
      part.title = DOCK_LABELS[name];
      part.setAttribute("aria-label", DOCK_LABELS[name]);
      Object.assign(part.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `calc(${(x1 - x0) * 100}% - 2px)`, height: `calc(${(y1 - y0) * 100}% - 2px)` });
      part.addEventListener("click", choose(() => dockWindow(state, dockOf(DOCKS[name]))));
      picture.append(part);
    });
    grid.append(picture);
  });
  layoutMenu.replaceChildren(grid);
  const row = (text, action) => {
    const item = makeEl("button", "menu-item", text);
    item.addEventListener("click", choose(action));
    layoutMenu.append(item);
  };
  if (state.dock) row("Let it float", () => floatWindow(state));
  row(autoArrange ? "Let all charts float" : "Arrange all charts", toggleArrange);

  layoutMenu.classList.add("open");
  const r = button.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = layoutMenu;
  layoutMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - w - 6, r.right - w))}px`;
  layoutMenu.style.top = `${r.bottom + h + 10 > window.innerHeight ? r.top - h - 6 : r.bottom + 6}px`;
}
document.addEventListener("pointerdown", e => {
  if (!e.target.closest("#layout-menu, .popup-place")) layoutMenu.classList.remove("open");
});

// ---- Shift + arrow keys: the front window goes to a side, then to a corner ----
const DOCK_KEYS = {
  ArrowLeft: { none: "left", right: null, ne: "nw", se: "sw", nw: "left", sw: "left", other: "left" },
  ArrowRight: { none: "right", left: null, nw: "ne", sw: "se", ne: "right", se: "right", other: "right" },
  ArrowUp: { none: "full", left: "nw", right: "ne", sw: "left", se: "right", bottom: null, other: "full" },
  ArrowDown: { none: "bottom", left: "sw", right: "se", nw: "left", ne: "right", full: null, top: null, other: "bottom" }
};
function dockWithKey(key) {
  const state = allWindows().sort((a, b) => (+b.el.style.zIndex || 0) - (+a.el.style.zIndex || 0))[0];
  if (!state) return;
  const from = state.dock ? dockName(state.dock) || "other" : "none";
  const to = from in DOCK_KEYS[key] ? DOCK_KEYS[key][from] : DOCK_KEYS[key].other;
  if (to === from) return;
  if (to) dockWindow(state, dockOf(DOCKS[to]));
  else floatWindow(state);
}

// ---- In the link of a view: "auto", or "0:0,0,50,100" for the first window, "b:", "k:" and "s:" for tools ----
const TOOL_LETTERS = { b: "bubble", k: "rank", s: "dist" };
function serializeDocks() {
  if (autoArrange) return "auto";
  const text = (name, { x0, y0, x1, y1 }) => `${name}:${[x0, y0, x1, y1].map(v => +(v * 100).toFixed(1)).join(",")}`;
  const letter = kind => Object.keys(TOOL_LETTERS).find(l => TOOL_LETTERS[l] === kind);
  return [
    ...Array.from(openWindows.values()).map((st, i) => st.dock && text(i, st.dock)),
    ...Array.from(toolWindows.values()).map(st => st.dock && text(letter(st.kind), st.dock))
  ].filter(Boolean).join(";");
}

function restoreDocks(saved) {
  if (!saved) return;
  if (saved === "auto") {
    arrangeCharts();
    return;
  }
  const windows = Array.from(openWindows.values());
  saved.split(";").forEach(part => {
    const [name, shares] = part.split(":");
    const state = TOOL_LETTERS[name] ? Array.from(toolWindows.values()).find(st => st.kind === TOOL_LETTERS[name]) : windows[+name];
    const values = (shares || "").split(",").map(v => +v / 100);
    const [x0, y0, x1, y1] = values;
    if (!state || state.dock || values.length !== 4 || !values.every(v => v >= 0 && v <= 1) || x1 - x0 < 0.1 || y1 - y0 < 0.1) return;
    dockWindow(state, dockOf(values));
  });
}
