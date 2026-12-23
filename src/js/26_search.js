// =========================================================================
// QUICK-JUMP BAR & SEARCH AUTOCOMPLETE
// =========================================================================
const featuredEl = document.getElementById("featured");
function buildFeatured() {
  featuredEl.innerHTML = "";
  level.featured.filter(hasAnyData).forEach(iso3 => {
    const btn = document.createElement("button");
    btn.className = "pill";
    btn.textContent = countryNames.get(iso3) || iso3;
    btn.title = "Click to open · Shift+click to add to the front window";
    btn.addEventListener("click", (e) => {
      focusCountry(iso3);
      if (e.shiftKey) addToFrontWindow(iso3);
      else openCountryWindow(iso3);
    });
    featuredEl.appendChild(btn);
  });
}
buildFeatured();

const searchInput = document.getElementById("country-search");
const searchResults = document.getElementById("search-results");
// Lower-case text that also finds a place, e.g. a region's English name or its country
const searchExtra = id => (level.searchText ? level.searchText.get(id) || "" : "");

function searchCountries(query, limit) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Array.from(countryNames.keys())
    .filter(hasAnyData)
    .map(iso3 => ({ iso3, name: countryNames.get(iso3) }))
    .filter(c => c.name.toLowerCase().includes(q) || c.iso3.toLowerCase().includes(q) || searchExtra(c.iso3).includes(q))
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

function pickSearchResult(iso3, addToFront) {
  searchInput.value = "";
  searchInput.blur(); // so that keyboard shortcuts work again
  searchResults.classList.remove("open");
  focusCountry(iso3);
  if (addToFront) addToFrontWindow(iso3);
  else openCountryWindow(iso3);
}

function renderSearchDropdown(query) {
  if (!query.trim()) {
    searchResults.classList.remove("open");
    searchResults.innerHTML = "";
    return;
  }
  const matches = searchCountries(query, 12);

  if (!matches.length) {
    searchResults.innerHTML = `<div class="search-item" style="cursor:default;opacity:0.6;">No matching ${level.one}</div>`;
    searchResults.classList.add("open");
    return;
  }

  searchResults.innerHTML = "";
  matches.forEach(item => {
    const pt = pointAt(activeMetric, item.iso3, viewYear);
    const row = document.createElement("div");
    row.className = "search-item";
    row.dataset.iso = item.iso3;
    row.title = "Click to open · Shift+click to add to the front window";
    row.innerHTML = `<span>${item.name}${level.isRegions ? ` <i>${level.parentName(item.iso3)}</i>` : ""}</span><span class="val">${pt ? `${activeMetric.fmtShort(pt.value)} (${pt.year})` : "—"}</span>`;
    row.addEventListener("click", (e) => pickSearchResult(item.iso3, e.shiftKey));
    searchResults.appendChild(row);
  });
  searchResults.classList.add("open");
}

searchInput.addEventListener("input", e => renderSearchDropdown(e.target.value));
searchInput.addEventListener("keydown", e => {
  if (e.key === "Enter") {
    const first = searchResults.querySelector(".search-item[data-iso]");
    if (first) pickSearchResult(first.dataset.iso, e.shiftKey);
  } else if (e.key === "Escape") {
    searchResults.classList.remove("open");
  }
});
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
const resetCamera = () => flyTo(level.home.rotate, level.home.zoom);
document.getElementById("btn-reset").addEventListener("click", resetCamera);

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
document.getElementById("btn-close-all").addEventListener("click", closeAllWindows);
