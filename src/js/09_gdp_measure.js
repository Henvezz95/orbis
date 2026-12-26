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

// The countries' figures for a measure; false if they could not be downloaded
async function loadGdpMeasure(id) {
  if (loadedMeasures.has(id)) return true;
  const { label } = GDP_MEASURES.find(x => x.id === id);
  try {
    await withBanner(`measure:${id}`, `Loading GDP (${label})…`, () => ensureGdpMeasure(id));
    return true;
  } catch (err) {
    showToast(`Couldn’t load GDP (${label}): ${err.message}`);
    return false;
  }
}

let wantedMeasure = null; // the last choice wins
async function setGdpMeasure(id) {
  wantedMeasure = id;
  if (id === gdpMeasure) return;
  if (!level.isRegions && !(await loadGdpMeasure(id))) return; // regions have all measures in one file
  if (wantedMeasure !== id) return;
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
