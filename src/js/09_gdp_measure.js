// =========================================================================
// GDP MEASURE SWITCH (shared by legend and windows)
// =========================================================================
const measureGroups = []; // every rendered button group, kept in sync

function buildMeasureGroup(container) {
  const buttons = new Map();
  GDP_MEASURES.forEach(ms => {
    const b = document.createElement("button");
    b.className = "measure-btn" + (ms.id === gdpMeasure ? " active" : "");
    b.textContent = ms.label;
    b.title = ms.title;
    b.addEventListener("click", () => setGdpMeasure(ms.id));
    container.appendChild(b);
    buttons.set(ms.id, b);
  });
  measureGroups.push(buttons);
  return buttons;
}

function syncMeasureButtons() {
  measureGroups.forEach(buttons => buttons.forEach((b, id) => b.classList.toggle("active", id === gdpMeasure)));
}

async function setGdpMeasure(id) {
  if (id === gdpMeasure) return;
  if (!level.isRegions && id !== "nominal" && !loadedMeasures.has(id)) {
    try {
      await withBanner(`measure:${id}`, `Loading ${id.toUpperCase()} GDP…`, () => ensureGdpMeasure(id));
    } catch (err) {
      showToast(`Couldn’t load ${id.toUpperCase()} GDP: ${err.message}`);
      syncMeasureButtons();
      return;
    }
  }
  gdpMeasure = id;
  arrival = null;
  syncMeasureButtons();
  if (viewYear !== null) {
    const [y0, y1] = yearRange.get(activeMetric.dataKey);
    viewYear = Math.max(y0, Math.min(y1, viewYear));
  }
  renderLegend();
  refreshViews();
  openWindows.forEach(st => {
    if (st.metric.variants) whenNear(st, () => renderPopup(st, true));
  });
  redrawTools();
  updateStatus();
  if (activeMetric.variants) syncMetricLive(activeMetric);
}
