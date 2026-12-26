// =========================================================================
// SEARCH — one box for places and indicators, whatever list they belong to
// =========================================================================
const searchInput = byId("country-search");
const searchResults = byId("search-results");

// Lower-case text that also finds a place, e.g. a region's English name or its country
const searchExtra = id => (GROUPS.has(id) ? plain(GROUPS.get(id).alias || "") : level.searchText ? level.searchText.get(id) || "" : "");
// What tells two places with the same name apart
const placeDetail = id => (GROUPS.has(id) ? memberCount(id) : level.isRegions ? level.parentName(id) || (id === level.aggregate ? "" : "whole country") : "");

const byNameStart = q => (a, b) => (plain(a.name).startsWith(q) ? 0 : 1) - (plain(b.name).startsWith(q) ? 0 : 1) ||
  a.name.localeCompare(b.name);

// Places of the list on screen
function searchCountries(query, limit) {
  const q = plain(query.trim());
  if (!q) return [];
  const isShortName = c => GROUPS.has(c.iso3) && [plain(c.name), ...searchExtra(c.iso3).split(" ")].includes(q); // "EU"
  return Array.from(countryNames.keys())
    .filter(hasAnyData)
    .map(iso3 => ({ iso3, name: countryNames.get(iso3) }))
    .filter(c => plain(c.name).includes(q) || searchExtra(c.iso3).includes(q) || (!GROUPS.has(c.iso3) && c.iso3.toLowerCase().includes(q)))
    .sort((a, b) => isShortName(b) - isShortName(a) || byNameStart(q)(a, b))
    .slice(0, limit);
}

// Places of the other lists: regions from the world view, countries and other regions from a region view
function searchOtherPlaces(query, limit) {
  const q = plain(query.trim());
  if (!q) return [];
  const countries = !level.isRegions ? [] : Object.keys(BUNDLE.names).filter(id => id !== WORLD && BUNDLE.metrics.population[id])
    .map(id => ({ levelId: "countries", id, name: countryNames.get(id), detail: "opens the world map" }));
  const regions = REGION_LISTS.filter(list => list.id !== level.id).flatMap(list => (BUNDLE.regionLists[list.id].places || [])
    .map(([id, name, country, alias]) => ({
      levelId: list.id, id, name, alias: alias || "",
      detail: `${countryNames.get(country) || country} · opens ${list.inText}`
    })));
  return [...countries, ...regions]
    .filter(p => !level.isRegions || p.levelId === "countries" || !hasAnyData(p.id)) // some regions are in both lists
    .filter(p => plain(p.name).includes(q) || (p.alias && plain(p.alias).includes(q)))
    .sort(byNameStart(q))
    .slice(0, limit);
}

// Indicators of one list of places; best matches first
function searchIndicators(query, levelId = level.id) {
  const q = plain(query.trim());
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = d => {
    const name = plain(d.name);
    const inName = words.every(w => name.includes(w));
    // "debt" finds "Public debt" before the many that merely start with the word
    const position = name.startsWith(q) || (inName && d.popular) ? 0 : inName ? 1 : 2;
    return position * 4 + (d.builtIn ? 0 : d.popular ? 1 : d.provider === "wb" ? 3 : 2);
  };
  return INDICATORS
    .filter(d => d.level === levelId && !d.hidden && words.every(w => d.search.includes(w)))
    .map(d => ({ d, rank: rank(d) }))
    .sort((a, b) => a.rank - b.rank)
    .map(x => x.d);
}

// What only the other lists of places have: [{ inText, entries }]
function searchOtherIndicators(query, limit) {
  return [{ id: "countries", inText: "countries" }, ...REGION_LISTS]
    .filter(list => list.id !== level.id)
    .map(({ id, inText }) => ({
      inText, entries: searchIndicators(query, id).filter(d => !counterpartOf(d.key, level.id).same).slice(0, limit)
    }))
    .filter(list => list.entries.length);
}

async function openPlaceElsewhere(place) {
  if (!(await setLevel(place.levelId, { arriving: true }))) return;
  const [lon, lat] = countryAnchor.get(place.id) || level.home.rotate.map(x => -x);
  const before = levelViews.get(level.id);
  openCountryWindow(place.id);
  flyTo([-lon, -Math.max(-70, Math.min(70, lat)), 0], before ? before.zoom : level.home.zoom);
}

// The results for the search box (both layouts). close() runs before anything opens.
function searchSections(query, close) {
  const found = searchCountries(query, 12);
  const here = found.map(c => {
    const pt = pointAt(activeMetric, c.iso3, viewYear);
    return {
      name: c.name,
      detail: placeDetail(c.iso3),
      value: pt ? `${activeMetric.fmtShort(pt.value)}${pt.year === viewYear ? "" : ` (${pt.year})`}` : "—",
      run: event => {
        close();
        focusCountry(c.iso3);
        if (event.shiftKey) addToFrontWindow(c.iso3);
        else openCountryWindow(c.iso3);
      }
    };
  });
  const elsewhere = searchOtherPlaces(query, 6).map(p => ({
    name: p.name,
    detail: p.detail,
    run: () => {
      close();
      openPlaceElsewhere(p);
    }
  }));
  const entries = searchIndicators(query);
  const indicators = entries.slice(0, 6).map(d => ({
    name: d.name,
    detail: d.note,
    run: () => {
      close();
      showIndicator(d.key);
    }
  }));
  if (entries.length > 6) {
    indicators.push({
      name: `All ${entries.length} matching indicators ›`,
      run: () => {
        close();
        openIndicatorList({ query });
      }
    });
  }
  if (!entries.length) {
    searchOtherIndicators(query, 3).forEach(({ inText, entries: others }) => indicators.push(...others.map(d => ({
      name: d.name,
      detail: `${d.note} · only for ${inText}`,
      run: () => {
        close();
        showIndicator(d.key);
      }
    }))));
  }
  const sections = [
    { title: level.isRegions ? "Regions" : found.some(c => GROUPS.has(c.iso3)) ? "Countries and groups" : "Countries", rows: here },
    { title: level.isRegions ? "On other maps" : "Regions", rows: elsewhere },
    { title: "Indicators", rows: indicators }
  ].filter(s => s.rows.length);
  // An indicator goes first when its name matches better than the names of the places
  const q = plain(query.trim());
  const startsWell = s => s.rows.some(r => plain(r.name).startsWith(q));
  if (sections.length > 1 && !sections.slice(0, -1).some(startsWell) && startsWell(sections[sections.length - 1])) sections.unshift(sections.pop());
  return sections;
}

function searchRow(result) {
  const row = makeEl("button", "li-row");
  const text = makeEl("span", "li-text");
  text.append(makeEl("b", "", result.name));
  if (result.detail) text.append(makeEl("small", "", result.detail));
  row.append(text);
  if (result.value) row.append(makeEl("span", "li-value", result.value));
  row.addEventListener("click", result.run);
  return row;
}

const FEATURED_GROUPS = ["EUU", "EMU", "G7", "BRICS", "ASEAN", "OED", "AFRICA", "LCN"];
const FEATURED_VIEWS = [
  ["Gapminder", "#m=gdppc&w=ITA,KOR,CHN,USA,IND&b=lifeexp,gdppc,1,0,1"],
  ["GDP race", "#m=gdp&k=top"],
  ["US states", "#m=oe_gdppc&w=US06;US48,US36,USA&r=97,-39,2.8"],
  ["G7 debt", "#m=imf:debt&w=ITA,JPN,USA,FRA,DEU,GBR,CAN"],
  ["EU vs US vs China", "#m=gdp&g=ppp&w=EUU,USA,CHN,IND"]
];
function featuredViewChips(close) {
  const chips = makeEl("div", "li-chips");
  FEATURED_VIEWS.forEach(([label, hash]) => {
    const chip = makeEl("button", "li-chip", label);
    chip.addEventListener("click", () => {
      close();
      closeAllWindows();
      const parsed = parseHashString(hash);
      if (parsed) applyView(parsed);
    });
    chips.append(chip);
  });
  return chips;
}
function placeChips(ids, pick) {
  const chips = makeEl("div", "li-chips");
  ids.filter(hasAnyData).forEach(id => {
    const chip = makeEl("button", "li-chip", placeName(id));
    chip.addEventListener("click", event => pick(id, event));
    chips.append(chip);
  });
  return chips;
}

// Fills "container" with results, or with suggestions while the box is empty
function renderSearch(container, query, close) {
  container.innerHTML = "";
  if (!query.trim()) {
    const open = (iso3, event) => {
      close();
      focusCountry(iso3);
      if (event.shiftKey) addToFrontWindow(iso3);
      else openCountryWindow(iso3);
    };
    container.append(makeEl("div", "li-head", level.isRegions ? "Regions to start from" : "Countries to start from"), placeChips(level.featured, open));
    if (!level.isRegions) {
      container.append(
        makeEl("div", "li-head", "Groups of countries"), placeChips(FEATURED_GROUPS, open),
        makeEl("div", "li-head", "Featured views"), featuredViewChips(close)
      );
    }
    container.append(makeEl("div", "li-note", "Also finds regions and indicators: try Texas, Tuscany, unemployment or CO2"));
    return;
  }
  const sections = searchSections(query, close);
  sections.forEach(s => container.append(makeEl("div", "li-head", s.title), ...s.rows.map(searchRow)));
  if (!sections.length) container.append(makeEl("div", "li-note", "No place or indicator matches: try fewer or different words"));
}

// ---- The box in the top bar ----
function closeSearch() {
  searchInput.value = "";
  searchInput.blur(); // so that keyboard shortcuts work again
  searchResults.classList.remove("open");
}

function openSearch() {
  if (!catalogueLoaded) {
    ensureCatalogue().then(() => {
      if (searchResults.classList.contains("open")) renderSearch(searchResults, searchInput.value, closeSearch);
    }).catch(() => {});
  }
  renderSearch(searchResults, searchInput.value, closeSearch);
  searchResults.scrollTop = 0;
  searchResults.classList.add("open");
}

searchInput.addEventListener("focus", openSearch);
searchInput.addEventListener("input", openSearch);
listKeys(searchInput, searchResults, closeSearch);
document.addEventListener("click", e => {
  if (!e.target.closest(".search-wrap")) {
    searchResults.classList.remove("open");
  }
  // Close any window's add-country bar when clicking outside that window
  openWindows.forEach(st => {
    if (st.el.classList.contains("adding") && !st.el.contains(e.target)) st.closeAddBar();
  });
});

let flight = null; // destination while the camera is moving
function flyTo(rotate, zoom) {
  flight = { rotate, zoom };
  const interpR = d3.interpolate(projection.rotate(), rotate);
  const interpZ = d3.interpolate(projection.scale() / baseScale, zoom);
  d3.transition().duration(550).ease(d3.easeCubicInOut).tween("reset", () => t => {
    projection.rotate(interpR(t)).scale(baseScale * interpZ(t));
    redrawGlobe();
  }).on("end", () => { flight = null; });
}
const resetCamera = () => {
  if (mapMode === "flat") {
    flatPan = [0, 0];
    flatZoom = 1;
    syncFlatProjection();
    redrawGlobe();
    return;
  }
  flyTo(level.home.rotate, level.home.zoom);
};

function closeAllWindows() {
  openWindows.forEach(s => {
    const gi = measureGroups.indexOf(s.measureBtns);
    if (gi >= 0) measureGroups.splice(gi, 1);
    s.el.remove();
  });
  openWindows.clear();
  toolWindows.forEach(st => closeToolWindow(st));
  cascadeIndex = 0;
  updateCountryFills();
  updateArcs();
  windowsChanged();
}
