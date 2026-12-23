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
tabByKey.get(activeMetric.key).classList.add("active");
renderLegend();
recomputeRanks();
syncTimelineControls();
updateStatus();

// Something to look at straight away; small screens get one comparison instead of two windows
function openDefaultWindows() {
  if (stageEl.clientWidth < 720) {
    createWindow(level.starters.phone, { x: 8, y: 8 });
  } else {
    createWindow(level.starters.left, computePopupPosition("left"));
    createWindow(level.starters.right, computePopupPosition("right"));
  }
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
      if (hasAnyData(iso3)) {
        featureByIso3.set(iso3, f);
        countryAnchor.set(iso3, mainLandmassCentroid(f));
      }
      return f;
    });

    countriesG.selectAll("path.country-path")
      .data(worldFeatures)
      .enter()
      .append("path")
      .attr("class", "country-path")
      .attr("fill", d => getCountryFill(d.properties.iso3))
      .on("pointermove", showTooltip)
      .on("pointerleave", () => {
        lastHover = null;
        tooltipEl.style.display = "none";
      })
      .on("click", (event, d) => {
        if (wasDragged) return;
        if (event.shiftKey) addToFrontWindow(d.properties.iso3);
        else openCountryWindow(d.properties.iso3);
      });

    redrawGlobe();

    const savedView = parseViewHash();
    if (!savedView) openDefaultWindows();
    // The address is rewritten only once a saved view is fully restored
    Promise.resolve(savedView && applyView(savedView)).finally(() => setInterval(writeViewHash, 700));

    // Non-blocking background refresh of the active metric
    syncMetricLive(activeMetric);
  })
  .catch(err => {
    initBanner.innerHTML = `<strong>Map geometry could not load.</strong><br/><span style="color:#5b636e;">An active internet connection is required to fetch D3 &amp; world-atlas TopoJSON.</span><br/><small>${err.message}</small>`;
  });

// Handle window resize smoothly
window.addEventListener("resize", () => {
  width = stageEl.clientWidth || window.innerWidth;
  height = stageEl.clientHeight || (window.innerHeight - 80);
  baseScale = Math.min(width, height) * 0.41;
  projection.translate([width / 2, height / 2]).scale(baseScale);
  redrawGlobe();
  // Keep chart windows reachable after the stage shrinks
  openWindows.forEach(st => {
    const maxLeft = Math.max(0, stageEl.clientWidth - st.el.offsetWidth);
    const maxTop = Math.max(0, stageEl.clientHeight - 40);
    st.el.style.left = `${Math.min(parseFloat(st.el.style.left) || 0, maxLeft)}px`;
    st.el.style.top = `${Math.min(parseFloat(st.el.style.top) || 0, maxTop)}px`;
  });
  updateArcs();
});
