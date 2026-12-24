// Topmost other window under the pointer (merge target while dragging)
function windowUnderPointer(x, y, exceptState) {
  let best = null;
  openWindows.forEach(st => {
    if (st === exceptState) return;
    const r = st.el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      if (!best || (+st.el.style.zIndex || 0) > (+best.el.style.zIndex || 0)) best = st;
    }
  });
  return best;
}

function makeDraggable(state) {
  const winEl = state.el;
  const handleEl = state.headerEl;
  let startX = 0, startY = 0, origLeft = 0, origTop = 0;
  let moving = false;
  let dropTarget = null;
  let zone = null; // where it would dock if released now

  function setDropTarget(target) {
    if (dropTarget === target) return;
    if (dropTarget) dropTarget.el.classList.remove("drop-target");
    dropTarget = target;
    if (dropTarget) dropTarget.el.classList.add("drop-target");
    winEl.classList.toggle("merging", !!dropTarget);
  }

  function onPointerMove(e) {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moving) {
      if (Math.hypot(dx, dy) < 5) return;
      moving = true;
      if (state.dock) {
        // Back to its own size, with the header still under the pointer
        const share = (startX - winEl.getBoundingClientRect().left) / winEl.offsetWidth;
        floatWindow(state);
        origLeft = startX - stageEl.getBoundingClientRect().left - share * winEl.offsetWidth;
      }
    }
    const maxLeft = Math.max(0, stageEl.clientWidth - winEl.offsetWidth);
    const maxTop = Math.max(0, stageEl.clientHeight - 40);
    const nextL = Math.max(0, Math.min(maxLeft, origLeft + dx));
    const nextT = Math.max(0, Math.min(maxTop, origTop + dy));
    winEl.style.left = `${nextL}px`;
    winEl.style.top = `${nextT}px`;
    zone = dockZoneAt(e.clientX, e.clientY, e.pointerType === "touch");
    showDockPreview(zone);
    setDropTarget(state.kind || zone ? null : windowUnderPointer(e.clientX, e.clientY, state));
    scheduleArcs();
  }

  function onPointerUp(e) {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    const target = dropTarget;
    setDropTarget(null);
    showDockPreview(null);
    if (!moving || e.type === "pointercancel") return;
    if (zone) dockWindow(state, dockOf(DOCKS[zone]));
    if (zone && zone !== "full") suggestArranging();
    else if (target) mergeWindows(state, target);
  }

  handleEl.addEventListener("pointerdown", (e) => {
    if (phone.on || e.target.closest("button, input")) return;
    bringToFront(winEl);
    startX = e.clientX;
    startY = e.clientY;
    origLeft = parseFloat(winEl.style.left) || 0;
    origTop = parseFloat(winEl.style.top) || 0;
    moving = false;
    zone = null;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  });

  // Double-click: full screen and back
  handleEl.addEventListener("dblclick", e => {
    if (phone.on || e.target.closest("button, input")) return;
    if (dockName(state.dock) === "full") floatWindow(state);
    else dockWindow(state, dockOf(DOCKS.full));
  });
  winEl.querySelector(".popup-place").addEventListener("click", e => openLayoutMenu(state, e.currentTarget));

  winEl.addEventListener("pointerdown", () => bringToFront(winEl));
}

// Resize from any side or corner: width changes the window, height changes the chart area
const MIN_WIN_W = 290;
const MIN_CHART_H = 120;

function scheduleChartRerender(state) {
  if (state.rerenderQueued) return;
  state.rerenderQueued = true;
  requestAnimationFrame(() => {
    state.rerenderQueued = false;
    if (state.el.isConnected) {
      if (state.render) state.render();
      else renderChart(state, false);
    }
    scheduleArcs();
  });
}

function makeResizable(state) {
  const winEl = state.el;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  ["n", "e", "s", "w", "nw", "ne", "sw", "se"].forEach(dir => {
    const handle = makeEl("div", `rz rz-${dir}`);
    handle.dataset.dir = dir;
    if (dir === "se") handle.title = "Drag to resize · double-click to reset";
    winEl.append(handle);
  });

  winEl.querySelectorAll(".rz").forEach(handle => {
    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      bringToFront(winEl);
      const dir = handle.dataset.dir;
      const start = {
        x: e.clientX,
        y: e.clientY,
        w: winEl.offsetWidth,
        h: state.chartBox.offsetHeight,
        left: parseFloat(winEl.style.left) || 0,
        top: parseFloat(winEl.style.top) || 0
      };
      const chrome = winEl.offsetHeight - start.h; // everything except the chart
      const dragLines = state.dock && dragDockLines(state, dir, e);
      if (state.dock && !dragLines) return; // a side along the edge of the screen
      winEl.classList.add("resizing");

      function onMove(ev) {
        if (dragLines) {
          dragLines(ev);
          return;
        }
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        const stageW = stageEl.clientWidth;
        const stageH = stageEl.clientHeight;
        let w = start.w;
        let h = start.h;
        let left = start.left;
        let top = start.top;
        if (dir.includes("e")) w = clamp(start.w + dx, MIN_WIN_W, stageW - start.left);
        if (dir.includes("w")) {
          w = clamp(start.w - dx, MIN_WIN_W, start.left + start.w);
          left = start.left + start.w - w;
        }
        if (dir.includes("s")) h = clamp(start.h + dy, MIN_CHART_H, stageH - start.top - chrome);
        if (dir.includes("n")) {
          h = clamp(start.h - dy, MIN_CHART_H, start.top + start.h);
          top = start.top + start.h - h;
        }
        winEl.style.width = `${w}px`;
        winEl.style.left = `${left}px`;
        winEl.style.top = `${top}px`;
        state.chartBox.style.height = `${h}px`;
        scheduleChartRerender(state);
      }

      function onUp() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        winEl.classList.remove("resizing");
        scheduleChartRerender(state);
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  });

  // Double-click the grip to restore the default size
  winEl.querySelector(".rz-se").addEventListener("dblclick", () => {
    if (state.dock) return;
    winEl.style.width = state.defaultWidth ? `${state.defaultWidth}px` : "";
    state.chartBox.style.height = state.defaultChartH ? `${state.defaultChartH}px` : "";
    scheduleChartRerender(state);
  });
}
