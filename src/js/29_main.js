// =========================================================================
// WORLD MAP + START
// =========================================================================
const initBanner = document.getElementById("init-banner");
initBanner.style.display = "block";

// The countries, and between them the areas whose status is not agreed (scripts/borders.py)
function buildWorldMap() {
  const [detailed, coarse] = WORLD_VERSIONS.map(t => topojson.feature(t, t.objects.countries).features);
  return {
    places: detailed.map((f, i) => {
      if (hasAnyData(f.id)) countryAnchor.set(f.id, mainLandmassCentroid(f));
      const name = countryNames.get(f.id) || WITHOUT_DATA[f.id];
      return { id: f.id, name, isPlace: true, ...shapeVersions(f.geometry, coarseGeometry(f.geometry, coarse[i].geometry)) };
    }),
    others: [],
    striped: stripedAreas(...WORLD_VERSIONS),
    dots: Object.entries(BUNDLE.smallPlaces).map(([id, place]) => {
      countryAnchor.set(id, place);
      return { id, name: placeName(id), isPlace: true, at: Array.from(unitVectors([place])) };
    }),
    lines: worldBorders(() => true, "#2a2f36")
  };
}

// Initial UI state (works even before the map is drawn)
renderBar();
renderLegend();
recomputeRanks();
syncTimelineControls();
updateStatus();

// Something to look at straight away; phones start with the globe alone
function openDefaultWindows() {
  if (phone.on) return;
  fitDefaultCharts();
  createWindow(level.starters.left, computePopupPosition("left"));
  createWindow(level.starters.right, computePopupPosition("right"));
}

// Once the files after this one have run
Promise.resolve()
  .then(() => {
    initBanner.style.display = "none";
    worldMap = buildWorldMap();
    updateCountryFills();
    globeCanvas.dataset.ready = "";
    redrawGlobe();

    const savedView = parseViewHash();
    if (!savedView) openDefaultWindows();
    // The address is rewritten only once a saved view is fully restored
    Promise.resolve(savedView && applyView(savedView)).finally(() => setInterval(writeWhenSettled, 350));

    // In the background: newer values for the active metric, and the starred catalogue indicators
    syncMetricLive(activeMetric);
    setTimeout(loadStarred, 1500);
    setTimeout(startWebGl, 400);
  })
  .catch(err => {
    initBanner.style.display = "block";
    initBanner.innerHTML = `<strong>The map could not be drawn.</strong><br/><small>${err.message}</small>`;
  });

// The window was resized, or the tablet turned
function onScreenChange() {
  updatePhoneMode();
  if (phone.on) return;
  fitDefaultCharts();
  allWindows().forEach(scheduleChartRerender);
  layoutDocks({ animate: false, rerender: false });
  redrawGlobe();
  // Keep chart windows reachable after the stage shrinks
  allWindows().filter(st => !st.dock).forEach(st => {
    const maxLeft = Math.max(0, stageEl.clientWidth - st.el.offsetWidth);
    const maxTop = Math.max(0, stageEl.clientHeight - 40);
    st.el.style.left = `${Math.min(parseFloat(st.el.style.left) || 0, maxLeft)}px`;
    st.el.style.top = `${Math.min(parseFloat(st.el.style.top) || 0, maxTop)}px`;
  });
  updateArcs();
}
window.addEventListener("resize", onScreenChange);
