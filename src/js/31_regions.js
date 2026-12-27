// =========================================================================
// REGIONS — lists of places inside countries, each loaded on first use:
//     the world's regions (OECD: states, provinces, ...) and Europe's smaller ones (Eurostat).
//     Regions behave like countries everywhere (windows, comparisons, rankings, bubble
//     chart); the national totals come from the same tables, so a region can be compared
//     with its own country. A new list needs an entry here, one in REGION_LISTS (06) and
//     its indicators (30); the map is prepared by 31_region_map.js.
// =========================================================================
const REGION_DETAILS = {
  oecd: {
    codeHeader: "oecd_code",
    aggregate: null, // no recent averages in the source
    noDataText: "Not covered by the OECD’s regional statistics",
    groupTable: [
      ["North America", "#f2b134", "USA CAN MEX CRI"],
      ["South America", "#4caf50", "BRA ARG CHL COL PER"],
      ["Europe", "#2f80d1", `GBR ${"DNK SWE FIN NOR ISL EST LVA LTU BEL NLD LUX FRA DEU AUT CHE IRL ITA ESP PRT GRC MLT CYP"} ${"POL CZE SVK HUN SVN HRV ROU BGR ALB SRB MNE MKD"}`],
      ["Russia & Turkey", "#7e57c2", "RUS TUR"],
      ["Asia", "#e5484d", "CHN IND IDN JPN KOR ISR"],
      ["Oceania", "#14a3a3", "AUS NZL"],
      ["Africa", "#ec6d2b", "ZAF TUN"]
    ],
    groupNote: "parts of the world",
    sizeKey: "oe_population", sizeMax: 1.3e8,
    bubble: { yKey: "oe_life", xKey: "oe_gdppc", xLog: true, yLog: false },
    featured: ["US06", "US36", "CA35", "ME09", "BR20", "CN19", "IN14", "JPD", "AU1", "ZA03", "ITC4", "UKI"],
    starters: { left: ["US06"], right: ["ITC4", "DE2", "CN19"] },
    home: { rotate: [52, -34, 0], zoom: 1.08 }, maxZoom: 32,
    // How far from its middle a country's regions are kept in view, in radians (0.22: about 1,400 km)
    reach: { USA: 0.42, CAN: 0.44, MEX: 0.26, BRA: 0.36, ARG: 0.33, CHL: 0.36, RUS: 0.62, CHN: 0.38, IND: 0.28, IDN: 0.42, AUS: 0.36 }
  },
  regions: {
    codeHeader: "nuts2",
    aggregate: EU, aggregateName: "EU", aggregateFullName: "European Union",
    noDataText: "Not covered by Eurostat’s regional statistics",
    groupTable: [
      ["Nordic & Baltic", "#2f80d1", "DNK SWE FIN NOR ISL EST LVA LTU"],
      ["Western", "#f2b134", "BEL NLD LUX FRA DEU AUT CHE LIE IRL"],
      ["Southern", "#e5484d", "ITA ESP PRT GRC MLT CYP"],
      ["Central & Eastern", "#4caf50", "POL CZE SVK HUN SVN HRV ROU BGR"],
      ["W. Balkans & Turkey", "#7e57c2", "ALB SRB MNE MKD BIH XKX TUR"]
    ],
    groupNote: "parts of Europe",
    sizeKey: "eu_population", sizeMax: 1.6e7,
    bubble: { yKey: "eu_unemployment", xKey: "eu_gdp_pps", xLog: true, yLog: false },
    featured: ["ITH5", "ITC4", "ITG1", "FR10", "DE21", "ES30", "ES51", "PL91", "AT13", "EL42", "SE11", "TR10"],
    starters: { left: ["ITH5"], right: ["ITC4", "ITG1", "ITA"] },
    home: { rotate: [-12, -51, 0], zoom: 3 }, maxZoom: 42,
    reach: {}
  }
};

// ---- The values of a list ----
// GDP in other measures: the file has one factor per country and year, because the source
// converts all regions of a country alike
function convertSeries(series, factors, countryOf) {
  const out = {};
  Object.entries(series).forEach(([id, [first, ...values]]) => {
    const own = factors[countryOf.get(id) || id];
    if (!own) return;
    const [firstFactor, ...factorList] = own;
    out[id] = [first, ...values.map((v, i) => {
      const factor = factorList[first + i - firstFactor]; // undefined before the first year and after the last
      return v === null || !factor ? null : v * factor;
    })];
  });
  return out;
}

// file: what scripts/build.py writes for an indicator: its figures, source, definition and marks
function addRegionMetric(m, { series, source, about, notes = [], flags = [], removed = [], not_shown: notShown = [], corrected = [], format, colors, scale, good = null }, regionLevel) {
  if (m.variants) {
    Object.entries(m.variants).forEach(([id, v]) =>
      loadPackedSeries(v.dataKey, id === "nominal" ? series : convertSeries(series, regionLevel.conversions[id], regionLevel.countryOf), v.scale));
  } else {
    loadPackedSeries(m.dataKey, series, m.scale);
  }
  if (m.fromList) {
    const entries = Array.from(store.get(m.dataKey).values());
    const latest = entries.filter(e => !AGGREGATES.has(e.iso3)).map(e => e.latest.value);
    Object.assign(m, inferDisplay(format || (m.unit.startsWith("%") ? "percent" : "number"), latest, { theme: m.theme, colors, scale }));
    m.allowNegative = entries.some(e => e.min.value < 0);
    m.fmtShort = m.fmt;
    m.goodDir = good;
  }
  seriesOf(m).forEach(({ dataKey, color }) => colorScales.set(dataKey, makeColorScale(color)));
  Object.assign(m, { sourceText: source, about, flags, removedPlaces: removed, notShown, corrections: m.variants ? regionLevel.corrected : corrected, countryOf: regionLevel.countryOf });
  m.notes = notes.map(text => ({ text, sources: [] }));
  const { detail, url } = sourceOf(m);
  m.aboutSource = [detail, url];
  m.worldLine = store.get(m.dataKey).has(regionLevel.aggregate);
  m.worldLabel = m.worldLine ? `${regionLevel.aggregateName} average` : "";
  METRIC_BY_KEY.set(m.key, m);
  return m;
}

// Indicators that do not come with the map have a small file each
async function openRegionIndicator(entry) {
  const list = REGION_LISTS.find(l => l.id === entry.level);
  const file = await fetchBesidePage(`${list.folder}/${entry.key}.json`, entry.key);
  return addRegionMetric(REGION_METRICS[list.id].find(m => m.key === entry.key), file, LEVELS[list.id]);
}

function buildRegionLevel(list, file) {
  const details = REGION_DETAILS[list.id];
  const places = Object.entries(file.regions);
  places.forEach(([id, r]) => countryNames.set(id, r.name));
  if (details.aggregate) countryNames.set(details.aggregate, details.aggregateFullName);
  const countryName = new Map(places.map(([id, r]) => [id, countryNames.get(r.country) || r.country]));
  const groupIndex = new Map(details.groupTable.flatMap(([, , codes], i) => codes.split(" ").map(c => [c, i])));
  registerRegionIndicators(list.id, file.list);
  const metrics = REGION_METRICS[list.id];

  const regionLevel = {
    ...list, ...details, isRegions: true, metrics, built: file.built,
    one: "region", many: "regions",
    countryOf: new Map(places.map(([id, r]) => [id, r.country])),
    conversions: file.conversions, corrected: file.corrected || [], // the notes on corrected conversions
    isPlace: id => countryName.has(id),
    parentName: id => countryName.get(id) || "",
    searchText: new Map(places.map(([id, r]) => [id, plain(`${r.alias || ""} ${countryName.get(id)}`)])),
    groups: details.groupTable.map(g => g[0]),
    groupColors: details.groupTable.map(g => g[1]),
    groupOf: new Map(places.map(([id, r]) => [id, groupIndex.get(r.country)]))
  };
  Object.entries(file.indicators).forEach(([key, content]) => addRegionMetric(metrics.find(m => m.key === key), content, regionLevel));
  regionLevel.map = buildRegionMap(file.map);
  return regionLevel;
}

// ---- Switching level: each one keeps its own windows and camera; the indicator and
//      the year stay the same when the other level has them ----
const levelViews = new Map(); // level id -> what was on screen when it was left
let levelBusy = false;

// Takes all windows off the screen, to come back later as they were
function hideWindows() {
  const hidden = { windows: Array.from(openWindows.values()), tools: Array.from(toolWindows.values()) };
  allWindows().forEach(st => { st.el.style.display = "none"; });
  openWindows.clear();
  toolWindows.clear();
  return hidden;
}

function showWindows({ windows, tools }) {
  [[windows, openWindows], [tools, toolWindows]].forEach(([list, registry]) => list.forEach(st => {
    st.el.style.display = "";
    registry.set(st.id, st);
  }));
}

function leaveLevel() {
  levelViews.set(level.id, {
    metric: activeMetric,
    year: viewYear,
    ...(flight || { rotate: projection.rotate(), zoom: projection.scale() / baseScale }),
    ...hideWindows()
  });
  hideTooltip();
  closeSearch();
}

// Which indicator and year to show in the level being opened: the nearest to the last ones
// chosen by the user, so going back and forth ends where it started
function carryOver(id, indicator) {
  const chosen = {
    key: arrival && arrival.metric === activeMetric ? arrival.chosen.key : activeMetric.key,
    year: arrival && arrival.year === viewYear ? arrival.chosen.year : viewYear
  };
  if (indicator) chosen.key = indicator;
  return { ...counterpartOf(chosen.key, id), year: chosen.year, chosen };
}

function enterLevel(id, { restoring, arriving, carried }) {
  level = LEVELS[id];
  stageEl.classList.toggle("regions", level.isRegions);

  const view = levelViews.get(id);
  if (view) showWindows(view);
  lastSelectionSignature = null;
  viewYear = carried ? carried.year : null;
  setMetric((carried && METRIC_BY_KEY.get(carried.key)) || (view ? view.metric : level.metrics[0]));
  windowsChanged();
  redrawGlobe();
  if (globeGl) globeGl.prepare(currentMap());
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
  if (levelBusy && !restoring) return false;
  stopPlay();
  const startedBy = restoring ? null : lesson;
  if (!LEVELS[id]) {
    levelBusy = true;
    try {
      const list = REGION_LISTS.find(l => l.id === id);
      LEVELS[id] = await withBanner(id, `Loading ${list.inText}…`, async () => {
        const file = await fetchBesidePage(`${list.folder}.json`, id);
        await untilShown();
        return buildRegionLevel(list, file);
      });
    } catch (err) {
      showToast(`Couldn’t open the regions: ${err.message}`);
      return false;
    } finally {
      levelBusy = false;
    }
  }
  if (startedBy && startedBy.isOver) return false; // the lesson was stopped during the download
  if (id === "countries" && !loadedMeasures.has(gdpMeasure)) { // chosen for the regions
    levelBusy = true;
    if (!(await loadGdpMeasure(gdpMeasure))) gdpMeasure = "nominal";
    syncMeasureButtons();
    levelBusy = false;
  }
  const carried = restoring ? null : carryOver(id, indicator);
  if (!restoring) {
    if (!fromHistory) rememberPlace();
    leaveLevel();
  }
  enterLevel(id, { restoring, arriving, carried });
  if (carried && !METRIC_BY_KEY.has(carried.key)) await showIndicator(carried.key); // needs a download
  arrival = carried && { metric: activeMetric, year: viewYear, chosen: carried.chosen };
  if (carried && !carried.same) {
    showToast(`No “${shorten(INDICATOR_BY_KEY.get(carried.chosen.key).name, 32)}” for ${level.isRegions ? level.inText : level.many}: showing “${shorten(activeMetric.label, 34)}”`);
  }
  return true;
}

// From the keyboard: a list of regions, or back to the world
function toggleLevel(id) {
  setLevel(level.id === id ? "countries" : id);
}

// ---- From a country to its regions ----
async function showRegionsOf(country) {
  if (!(await setLevel(regionListOf(country), { arriving: true }))) return;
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
  const reach = level.reach[country] || 0.22;
  const features = level.map.features.filter(f => level.countryOf.get(f.id) === country);
  const anchors = features.map(f => countryAnchor.get(f.id));
  const totalDistance = anchors.map(a => d3.sum(anchors, b => d3.geoDistance(a, b)));
  const middle = anchors[d3.minIndex(totalDistance)];
  const near = features.filter((_, i) => d3.geoDistance(anchors[i], middle) < reach);
  const outline = { type: "MultiPoint", coordinates: near.flatMap(outlineOf).filter(point => d3.geoDistance(point, middle) < reach + 0.06) };

  // Seen from right above, its left, right, top and bottom are at the same distance from the centre
  const flat = d3.geoOrthographic().scale(1).translate([0, 0]).rotate([-middle[0], -middle[1]]);
  const extent = () => d3.geoPath(flat).bounds(outline);
  for (let i = 0; i < 3; i++) {
    const [[x0, y0], [x1, y1]] = extent();
    flat.rotate(flat.invert([(x0 + x1) / 2, (y0 + y1) / 2]).map(angle => -angle));
  }
  const [[x0, y0], [x1, y1]] = extent();
  const size = Math.max(0.024, x1 - x0, y1 - y0);
  flyTo(flat.rotate(), Math.max(1, Math.min(level.maxZoom * 0.7, 1.75 / size))); // with the surroundings of a small one
}
