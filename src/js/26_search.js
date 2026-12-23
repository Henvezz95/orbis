// =========================================================================
// QUICK-JUMP BAR & SEARCH AUTOCOMPLETE
// =========================================================================
const FEATURED_COUNTRIES = ["ITA", "KOR", "USA", "CHN", "IND", "JPN", "CHL", "URY", "ARG", "KAZ", "NER", "FRA"];
const featuredEl = document.getElementById("featured");
FEATURED_COUNTRIES.forEach(iso3 => {
  if (!hasAnyData(iso3)) return;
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

const searchInput = document.getElementById("country-search");
const searchResults = document.getElementById("search-results");
const searchable = Array.from(countryNames.keys()).filter(hasAnyData);

function searchCountries(query, limit) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return searchable
    .map(iso3 => ({ iso3, name: countryNames.get(iso3) }))
    .filter(c => c.name.toLowerCase().includes(q) || c.iso3.toLowerCase().includes(q))
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

function pickSearchResult(iso3, addToFront) {
  searchInput.value = "";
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
    searchResults.innerHTML = `<div class="search-item" style="cursor:default;opacity:0.6;">No matching country</div>`;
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
    row.innerHTML = `<span>${item.name}</span><span class="val">${pt ? `${activeMetric.fmtShort(pt.value)} (${pt.year})` : "—"}</span>`;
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

document.getElementById("btn-reset").addEventListener("click", () => {
  const interpR = d3.interpolate(projection.rotate(), [-14, -36, 0]);
  const interpS = d3.interpolate(projection.scale(), baseScale);
  d3.transition().duration(550).ease(d3.easeCubicInOut).tween("reset", () => t => {
    projection.rotate(interpR(t)).scale(interpS(t));
    redrawGlobe();
  });
});

document.getElementById("btn-close-all").addEventListener("click", () => {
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
});
