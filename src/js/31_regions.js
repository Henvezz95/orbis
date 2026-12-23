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
    .on("click", (event, d) => pickPlace(event, d.id));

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
  const countryName = new Map(places.map(([id, r]) => [id, countryNames.get(r.country) || r.country]));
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
    id: "regions", isRegions: true, name: "Europe’s regions", shortName: "Europe", built: file.meta.built,
    countryOf: new Map(places.map(([id, r]) => [id, r.country])),
    one: "region", many: "regions", codeHeader: "nuts2",
    metrics: REGION_METRICS,
    aggregate: EU, aggregateName: "EU",
    isPlace: id => countryName.has(id),
    parentName: id => countryName.get(id) || "",
    searchText: new Map(places.map(([id, r]) => [id, plain(`${r.alias || ""} ${countryName.get(id)}`)])),
    noDataText: "Not covered by Eurostat's regional statistics",
    groups: REGION_GROUPS.map(g => g[0]),
    groupColors: REGION_GROUPS.map(g => g[1]),
    groupOf: new Map(places.map(([id, r]) => [id, groupIndex.get(r.country)])),
    groupNote: "parts of Europe",
    sizeKey: "eu_population", sizeMax: 1.6e7,
    bubble: { yKey: "eu_unemployment", xKey: "eu_gdp_pps", xLog: true, yLog: false },
    featured: ["ITH5", "ITC4", "ITG1", "FR10", "DE21", "ES30", "ES51", "PL91", "AT13", "EL42", "SE11", "TR10"],
    starters: { left: ["ITH5"], right: ["ITC4", "ITG1", "ITA"] },
    home: { rotate: [-12, -51, 0], zoom: 3 }, maxZoom: 30
  };
}

// ---- Switching level: each one keeps its own windows and camera; the indicator and
//      the year stay the same when the other level has them ----
const levelViews = new Map(); // level id -> what was on screen when it was left
let arrival = null; // indicator and year shown on entering the current level
let levelBusy = false;

function leaveLevel() {
  levelViews.set(level.id, {
    metric: activeMetric,
    year: viewYear,
    ...(flight || { rotate: projection.rotate(), zoom: projection.scale() / baseScale }),
    windows: Array.from(openWindows.values()),
    tools: Array.from(toolWindows.values())
  });
  [...openWindows.values(), ...toolWindows.values()].forEach(st => { st.el.style.display = "none"; });
  openWindows.clear();
  toolWindows.clear();
  tooltipEl.style.display = "none";
  lastHover = null;
  closeSearch();
}

// Which indicator and year to show in the level being opened
function carryOver(id, indicator) {
  const before = levelViews.get(id);
  const untouched = before && arrival && arrival.metric === activeMetric;
  const year = untouched && arrival.year === viewYear ? before.year : viewYear;
  if (indicator) return { key: indicator, same: true, year };
  // Nothing was changed here: go back to exactly what was shown there
  if (untouched) return { key: before.metric.key, same: true, year };
  return { ...counterpartOf(activeMetric.key, id), year };
}

function enterLevel(id, { restoring, arriving, carried }) {
  level = LEVELS[id];
  stageEl.classList.toggle("regions", level.isRegions);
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
  viewYear = carried ? carried.year : null;
  setMetric((carried && METRIC_BY_KEY.get(carried.key)) || (view ? view.metric : level.metrics[0]));
  windowsChanged();
  redrawGlobe();
  if (restoring) return;
  if (view) {
    if (!arriving) flyTo(view.rotate, view.zoom);
  } else {
    if (!arriving) {
      resetCamera();
      openDefaultWindows();
    }
    loadStarred();
  }
}

// restoring: a link is being opened, so there is nothing to keep
// arriving:  the caller moves the camera and opens the charts
// indicator: show this one instead of the current one
async function setLevel(id, { restoring = false, arriving = false, fromHistory = false, indicator = null } = {}) {
  if (level.id === id) return indicator ? showIndicator(indicator) : true;
  if (levelBusy) return false;
  stopPlay();
  if (!LEVELS[id]) {
    levelBusy = true;
    try {
      const file = await withBanner("Loading Europe’s regions…", fetchRegionFile());
      LEVELS.regions = buildRegionLevel(file);
      drawRegionMap(file.map);
    } catch (err) {
      showToast(`Couldn’t open the regions: ${err.message}`);
      return false;
    } finally {
      levelBusy = false;
    }
  }
  const from = INDICATOR_BY_KEY.get(activeMetric.key);
  const carried = restoring ? null : carryOver(id, indicator);
  if (!restoring) {
    if (!fromHistory) rememberPlace();
    leaveLevel();
  }
  enterLevel(id, { restoring, arriving, carried });
  if (carried && !METRIC_BY_KEY.has(carried.key)) await showIndicator(carried.key); // needs a download
  arrival = { metric: activeMetric, year: viewYear };
  if (carried && !carried.same) {
    showToast(`No “${shorten(from.name, 32)}” for ${level.many}: showing “${shorten(activeMetric.label, 34)}”`);
  }
  return true;
}

function toggleLevel() {
  setLevel(level.isRegions ? "countries" : "regions");
}

// ---- From a country to its regions ----
async function showRegionsOf(country) {
  if (!(await setLevel("regions", { arriving: true }))) return;
  frameRegionsOf(country);
  if (phone.on || Array.from(openWindows.values()).some(st => st.countries.some(id => id === country || level.countryOf.get(id) === country))) return;
  // The whole country next to its largest regions
  const size = id => (store.get(level.sizeKey).get(id) ? store.get(level.sizeKey).get(id).latest.value : 0);
  const largest = Array.from(level.countryOf).filter(([, c]) => c === country).map(([id]) => id)
    .sort((a, b) => size(b) - size(a)).slice(0, 3);
  createWindow([country, ...largest].filter(hasAnyData), computePopupPosition("left"));
}

// Fills the view with a country, leaving out far-away regions such as the Canary Islands
function frameRegionsOf(country) {
  const REACH = 0.22; // radians, about 1,400 km
  const features = regionsG.selectAll("path").data().filter(f => level.countryOf.get(f.id) === country);
  const anchors = features.map(f => countryAnchor.get(f.id));
  const totalDistance = anchors.map(a => d3.sum(anchors, b => d3.geoDistance(a, b)));
  const middle = anchors[d3.minIndex(totalDistance)];
  const near = features.filter((_, i) => d3.geoDistance(anchors[i], middle) < REACH);
  const centre = d3.geoCentroid({ type: "FeatureCollection", features: near });
  const outline = near.flatMap(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flatMap(rings => rings[0]))
    .filter(point => d3.geoDistance(point, middle) < REACH + 0.06);
  const radius = Math.max(0.012, d3.max(outline, point => d3.geoDistance(point, centre)));
  flyTo([-centre[0], -centre[1], 0], Math.max(1, Math.min(level.maxZoom, 0.86 / Math.sin(radius))));
}
