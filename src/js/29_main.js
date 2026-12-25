// =========================================================================
// LOAD WORLD TOPOLOGY + START
// =========================================================================
const initBanner = document.getElementById("init-banner");
initBanner.style.display = "block";

const TOPO_URLS = [
  "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json",
  "https://unpkg.com/world-atlas@2/countries-110m.json"
];

async function loadWorldTopology() {
  for (const url of TOPO_URLS) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      return await resp.json();
    } catch (_) {
      // Try next CDN
    }
  }
  throw new Error("Could not load world-atlas TopoJSON from CDN.");
}

// Initial UI state (works even before the map geometry arrives)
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

loadWorldTopology()
  .then(world => {
    initBanner.style.display = "none";
    const geo = topojson.feature(world, world.objects.countries);

    worldFeatures = geo.features.map(f => {
      const rawId = String(f.id ?? "").padStart(3, "0");
      const mapped = ISO_NUM_MAP[rawId] || ISO_NUM_MAP[String(f.id)];
      const featName = (f.properties && f.properties.name) || "Unknown";
      const iso3 = mapped ? mapped[0] : (NAME_TO_ISO3[featName] || `ID_${rawId}`);
      const name = countryNames.get(iso3) || (mapped ? mapped[1] : featName);
      f.properties = { ...f.properties, iso3, displayName: name };
      if (hasAnyData(iso3)) countryAnchor.set(iso3, mainLandmassCentroid(f));
      return f;
    });
    const borders = drawableLines(topojson.mesh(world, world.objects.countries));
    worldMap = {
      places: worldFeatures.map(f => ({
        id: f.properties.iso3, name: f.properties.displayName, isPlace: true, ...shapeVersions(f.geometry)
      })),
      others: [],
      dots: Object.entries(BUNDLE.smallPlaces).map(([id, place]) => {
        countryAnchor.set(id, place);
        return { id, name: placeName(id), isPlace: true, at: Array.from(unitVectors([place])) };
      }),
      lines: [{ versions: [borders, borders], color: "#2a2f36", width: 0.55 }]
    };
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
    initBanner.innerHTML = `<strong>Map geometry could not load.</strong><br/><span style="color:#5b636e;">An active internet connection is required to fetch D3 &amp; world-atlas TopoJSON.</span><br/><small>${err.message}</small>`;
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
