// =========================================================================
// EUROPEAN REGIONS — a second level beside the countries, loaded on first use.
//     Regions behave like countries everywhere (windows, comparisons, rankings,
//     bubble chart); the national totals and the EU average come from the same
//     Eurostat tables, so a region can be compared with its own country.
// =========================================================================
const NOT_COVERED_FILL = "#e6e8e2";
const REGION_GROUPS = [
  ["Nordic & Baltic", "#2f80d1", "DNK SWE FIN NOR ISL EST LVA LTU"],
  ["Western", "#f2b134", "BEL NLD LUX FRA DEU AUT CHE LIE IRL"],
  ["Southern", "#e5484d", "ITA ESP PRT GRC MLT CYP"],
  ["Central & Eastern", "#4caf50", "POL CZE SVK HUN SVN HRV ROU BGR"],
  ["W. Balkans & Turkey", "#7e57c2", "ALB SRB MNE MKD BIH XKX TUR"]
];

// The regions file sits beside the page; a copy opened from disk uses the public one
async function fetchRegionFile() {
  const site = document.querySelector('meta[property="og:url"]').content;
  for (const url of ["regions.json", `${site}regions.json`]) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return await resp.json();
    } catch (_) {
      // Try the next address
    }
  }
  throw new Error("the regional data could not be downloaded");
}

const regionLayer = name => globeG.append("g").attr("class", name).style("display", "none");
const neighboursG = regionLayer("neighbours-layer");
const regionsG = regionLayer("regions-layer");
const bordersG = regionLayer("region-borders");

function drawRegionMap(map) {
  const { regions, neighbours } = map;
  const shapes = (topology, name) => topojson.feature(topology, topology.objects[name]).features.map(f => {
    f.properties = { ...f.properties, iso3: f.id, displayName: countryNames.get(f.id) || f.properties.name };
    return f;
  });
  const interactive = sel => sel
    .on("pointermove", showTooltip)
    .on("pointerleave", () => {
      lastHover = null;
      tooltipEl.style.display = "none";
    });

  interactive(neighboursG.selectAll("path").data(shapes(neighbours, "neighbours")).enter().append("path")
    .attr("class", "neighbour-path region-map")
    .attr("fill", NOT_COVERED_FILL));

  const features = shapes(regions, "regions");
  features.forEach(f => countryAnchor.set(f.id, mainLandmassCentroid(f)));
  interactive(regionsG.selectAll("path").data(features).enter().append("path")
    .attr("class", "country-path region-path region-map"))
    .on("click", (event, d) => {
      if (wasDragged) return;
      if (event.shiftKey) addToFrontWindow(d.id);
      else openCountryWindow(d.id);
    });

  // National borders stand out from the borders between regions
  bordersG.append("path").attr("class", "national-border region-map")
    .datum(topojson.mesh(regions, regions.objects.regions, (a, b) => a !== b && a.properties.country !== b.properties.country));

  // The coarse world map stays visible only where the detailed one has no shape
  const detailed = new Set([...features.map(f => regionCode3(f.properties.country)), ...neighbours.objects.neighbours.geometries.map(g => g.id)]);
  countriesG.selectAll("path.country-path").classed("region-map", d => !detailed.has(d.properties.iso3));
}
const regionCode3 = country => (country === "XK" ? "XKX" : country);

function buildRegionLevel(file) {
  const places = Object.entries(file.regions);
  places.forEach(([id, r]) => countryNames.set(id, r.name));
  countryNames.set(EU, "European Union");
  const countryOf = new Map(places.map(([id, r]) => [id, countryNames.get(r.country) || r.country]));
  const groupIndex = new Map(REGION_GROUPS.flatMap(([, , codes], i) => codes.split(" ").map(c => [c, i])));

  Object.entries(file.metrics).forEach(([dataKey, series]) => {
    const metric = REGION_METRICS.find(m => m.dataKey === dataKey);
    loadPackedSeries(dataKey, series, metric ? metric.scale : 1);
  });
  REGION_METRICS.forEach(m => {
    m.sourceText = file.meta.sources[m.key];
    m.worldLine = store.get(m.dataKey).has(EU);
    m.worldLabel = m.worldLine ? "EU average" : "";
    colorScales.set(m.dataKey, makeColorScale(m.color));
    METRIC_BY_KEY.set(m.key, m);
  });

  return {
    id: "regions", isRegions: true, built: file.meta.built,
    one: "region", many: "regions", codeHeader: "nuts2",
    metrics: REGION_METRICS,
    aggregate: EU, aggregateName: "EU",
    isPlace: id => countryOf.has(id),
    parentName: id => countryOf.get(id) || "",
    searchText: new Map(places.map(([id, r]) => [id, `${r.alias || ""} ${countryOf.get(id)}`.toLowerCase()])),
    noDataText: "Not covered by Eurostat's regional statistics",
    groups: REGION_GROUPS.map(g => g[0]),
    groupColors: REGION_GROUPS.map(g => g[1]),
    groupOf: new Map(places.map(([id, r]) => [id, groupIndex.get(r.country)])),
    groupNote: "parts of Europe",
    sizeKey: "eu_population", sizeMax: 1.6e7,
    bubble: { yKey: "eu_unemployment", xKey: "eu_gdp_pps", xLog: true, yLog: false },
    featured: ["ITH5", "ITC4", "ITG1", "FR10", "DE21", "ES30", "ES51", "PL91", "AT13", "EL42", "SE11", "TR10"],
    starters: { left: ["ITH5"], right: ["ITC4", "ITG1", "ITA"], phone: ["ITC4", "ITG1", "ITA"] },
    home: { rotate: [-12, -51, 0], zoom: 3 }, maxZoom: 30
  };
}

// ---- Switching level: each one keeps its own windows, metric, year and camera ----
const levelViews = new Map(); // level id -> what was on screen when it was left
let levelBusy = false;

function leaveLevel() {
  levelViews.set(level.id, {
    metric: activeMetric,
    year: viewYear,
    ...(flight || { rotate: projection.rotate(), scale: projection.scale() }),
    windows: Array.from(openWindows.values()),
    tools: Array.from(toolWindows.values())
  });
  [...openWindows.values(), ...toolWindows.values()].forEach(st => { st.el.style.display = "none"; });
  openWindows.clear();
  toolWindows.clear();
  tooltipEl.style.display = "none";
  lastHover = null;
  searchInput.value = "";
  searchResults.classList.remove("open");
}

function enterLevel(id, restoring) {
  level = LEVELS[id];
  document.querySelectorAll("#level-tabs button").forEach(b => b.classList.toggle("active", b.dataset.level === id));
  stageEl.classList.toggle("regions", level.isRegions);
  searchInput.placeholder = `Search ${level.one}...`;
  [neighboursG, regionsG, bordersG].forEach(g => g.style("display", level.isRegions ? null : "none"));
  countriesG.selectAll("path.country-path")
    .style("display", null)
    .classed("selected", false)
    .style("stroke", null)
    .attr("fill", NOT_COVERED_FILL);
  if (level.isRegions) countriesG.selectAll("path.country-path:not(.region-map)").style("display", "none");

  const view = levelViews.get(id);
  if (view) {
    [[view.windows, openWindows], [view.tools, toolWindows]].forEach(([list, registry]) => list.forEach(st => {
      st.el.style.display = "";
      registry.set(st.id, st);
    }));
  }
  // The detailed shapes have short edges, so they need no extra points to follow the sphere
  projection.precision(level.isRegions ? 0 : Math.SQRT1_2);
  lastSelectionSignature = null;
  buildMetricTabs();
  buildFeatured();
  viewYear = view ? view.year : null;
  setMetric(view ? view.metric : level.metrics[0]);
  redrawGlobe();
  if (restoring) return;
  if (view) {
    flyTo(view.rotate, view.scale);
  } else {
    flyTo(level.home.rotate, baseScale * level.home.zoom);
    openDefaultWindows();
  }
}

async function setLevel(id, { restoring = false } = {}) {
  if (level.id === id) return true;
  if (levelBusy) return false;
  stopPlay();
  if (!LEVELS[id]) {
    levelBusy = true;
    initBanner.textContent = "Loading Europe's regions...";
    initBanner.style.display = "block";
    try {
      const file = await fetchRegionFile();
      LEVELS.regions = buildRegionLevel(file);
      drawRegionMap(file.map);
    } catch (err) {
      showToast(`Couldn't open the regions: ${err.message}`);
      return false;
    } finally {
      levelBusy = false;
      initBanner.style.display = "none";
    }
  }
  if (!restoring) leaveLevel(); // when a link is being opened there is nothing to keep
  enterLevel(id, restoring);
  return true;
}

function toggleLevel() {
  setLevel(level.isRegions ? "countries" : "regions");
}

document.getElementById("level-tabs").addEventListener("click", e => {
  const button = e.target.closest("button");
  if (button) setLevel(button.dataset.level);
});
