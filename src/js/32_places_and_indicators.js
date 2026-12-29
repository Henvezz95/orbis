// =========================================================================
// THE TWO LISTS — where (places) and what (indicators), the same on every screen.
//     On large screens they drop down from the bar, on phones from the top row (36).
//     New data means a new line in one of these lists, not a new button.
// =========================================================================
const dropEl = byId("drop");
let dropButton = null; // the button the open list belongs to

function openList(kind, button, fill) {
  if (phone.on) {
    openPhonePanel(kind, kind === "indicators" ? "top fill" : "top", fill);
    return;
  }
  const wasOpen = dropButton === button && dropEl.dataset.kind === kind && !fill.always;
  closeLists();
  if (wasOpen) return;
  dropButton = button;
  dropEl.innerHTML = "";
  dropEl.dataset.kind = kind;
  dropEl.classList.add("open");
  button.setAttribute("aria-expanded", "true");
  fill(dropEl);
  const { left, bottom } = button.getBoundingClientRect();
  dropEl.style.top = `${bottom + 6}px`;
  dropEl.style.left = `${Math.max(8, Math.min(left, window.innerWidth - dropEl.offsetWidth - 12))}px`;
}

function closeLists() {
  if (dropButton) dropButton.setAttribute("aria-expanded", "false");
  dropButton = null;
  dropEl.classList.remove("open");
  closePhonePanel();
}

document.addEventListener("pointerdown", e => {
  if (dropButton && !e.target.closest("#drop, #btn-place, #btn-indicator")) closeLists();
});

// ---- Parts shared by both lists and by the search ----
// A line with a name, a note and an optional star
function listRow({ name, note, active = false, star = null, run }) {
  const row = makeEl("div", `li-item${active ? " active" : ""}`);
  const main = makeEl("button", "li-row");
  const text = makeEl("span", "li-text");
  text.append(makeEl("b", "", name), makeEl("small", "", note));
  main.append(text);
  main.addEventListener("click", run);
  row.append(main);
  if (star) row.append(star);
  return row;
}

// Arrow keys move through the rows of a list, Enter opens the marked or the first one
function listKeys(input, container, close) {
  input.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      close();
      return;
    }
    const rows = Array.from(container.querySelectorAll(".li-row"));
    if (!rows.length) return;
    const at = rows.findIndex(r => r.classList.contains("kb"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = at < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : (at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((r, i) => r.classList.toggle("kb", i === next));
      rows[next].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      rows[Math.max(0, at)].dispatchEvent(new MouseEvent("click", { shiftKey: e.shiftKey }));
    }
  });
}

// ---- Where ----
// Which list has the regions of a country, and how many: the finer ones where there are two
const countryRegions = new Map();
["regions", "oecd"].forEach(id => Object.entries(BUNDLE.regionLists[id].byCountry || {})
  .forEach(([country, count]) => {
    if (count > 1 && !countryRegions.has(country)) countryRegions.set(country, { list: id, count });
  }));
const regionListOf = country => countryRegions.get(country).list;

const REGION_WORDS = {
  states: "USA MEX BRA AUS IND", provinces: "CAN CHN ARG IDN ZAF", departments: "COL"
};
// "51 states", or nothing for a country without regions
function regionsText(country) {
  if (level.isRegions || !countryRegions.has(country)) return "";
  const word = Object.keys(REGION_WORDS).find(w => REGION_WORDS[w].includes(country)) || "regions";
  return `${countryRegions.get(country).count} ${word}`;
}
const countryCount = Object.keys(BUNDLE.metrics.population).length - 1; // without the world total

function openPlaceList() {
  openList("places", placeBtn, panel => {
    const place = (id, name, note) => listRow({
      name,
      note,
      active: level.id === id,
      run: () => {
        closeLists();
        setLevel(id);
      }
    });
    const note = (id, what) => `${BUNDLE.regionLists[id].count} ${what} ${BUNDLE.regionLists[id].countries} countries · ${REGION_LISTS.find(l => l.id === id).publisher}`;
    panel.append(
      place("countries", "World", `${countryCount} countries, since ${FIRST_DATA_YEAR}`),
      makeEl("div", "li-head", "Regions within countries"),
      place("oecd", "World’s regions", note("oecd", "states and provinces in")),
      place("regions", "Europe’s regions", note("regions", "smaller regions in")),
      makeEl("div", "li-head", "Go to the regions of one country")
    );
    countriesByContinent().forEach(([continent, countries]) => {
      const chips = makeEl("div", "li-chips", makeEl("span", "li-chips-name", continent));
      countries.forEach(c => {
        const chip = makeEl("button", "li-chip", c.name);
        chip.append(makeEl("i", "", String(c.count)));
        chip.addEventListener("click", () => {
          closeLists();
          showRegionsOf(c.id);
        });
        chips.append(chip);
      });
      panel.append(chips);
    });
  });
}

// Countries with regions, the continents outside Europe first because they are fewer
const CONTINENTS = {
  Americas: "USA CAN MEX CRI BRA ARG CHL COL PER",
  "Asia & Pacific": "CHN IND IDN JPN KOR ISR AUS NZL",
  Africa: "ZAF TUN"
};
function countriesByContinent() {
  const continentOf = id => Object.keys(CONTINENTS).find(c => CONTINENTS[c].includes(id)) || "Europe";
  const countries = Array.from(countryRegions, ([id, { count }]) => ({ id, count, name: countryNames.get(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const groups = d3.group(countries, c => continentOf(c.id));
  return [...Object.keys(CONTINENTS), "Europe"].map(name => [name, groups.get(name)]);
}

// ---- What ----
// query: text already in the search box; choose(key): used instead of showing the indicator on the map
function openIndicatorList({ query = "", choose = null, title = "" } = {}) {
  const fill = panel => fillIndicatorList(panel, { query, choose, title });
  fill.always = !!(query || choose);
  openList("indicators", indicatorBtn, fill);
}

function fillIndicatorList(panel, { query, choose, title }) {
  if (level.id === "countries" && !catalogueLoaded) {
    panel.append(makeEl("div", "li-note", "Loading indicator catalogue…"));
    ensureCatalogue().then(() => {
      if (!panel.isConnected) return;
      panel.innerHTML = "";
      fillIndicatorList(panel, { query, choose, title });
    }).catch(err => {
      if (panel.isConnected) panel.innerHTML = `<div class="li-note">Couldn’t load indicators: ${escapeHtml(err.message)}</div>`;
    });
    return;
  }
  const own = INDICATORS.filter(d => d.level === level.id && !d.hidden);
  let theme = "starred";

  const head = makeEl("div", "wh-head");
  const input = makeEl("input", "li-search");
  input.type = "text";
  input.autocomplete = "off";
  input.enterKeyHint = "search";
  input.value = query;
  input.placeholder = title || `Search ${countText(own.length, "indicator")}…`;
  input.setAttribute("aria-label", input.placeholder);
  const close = makeEl("button", "li-close", "×");
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", closeLists);
  head.append(input, close);
  const nav = makeEl("div", "wh-themes");
  const list = makeEl("div", "wh-list");
  panel.append(head, nav, list);

  const pick = key => {
    closeLists();
    if (choose) choose(key);
    else showIndicator(key);
  };

  const row = d => {
    const star = makeEl("button", "star");
    setStarLook(star, isStarred(d.key));
    star.addEventListener("click", () => {
      toggleStar(d.key);
      setStarLook(star, isStarred(d.key));
    });
    const active = !choose && d.key === activeMetric.key;
    const item = listRow({ name: d.name, note: d.note, active, star, run: () => pick(d.key) });
    if (!active || !activeMetric.variants) return [item];
    const measures = optionLine("Measured in", segmented(GDP_MEASURES, gdpMeasure, setGdpMeasure));
    return [item, measures];
  };
  const section = (text, entries) => (entries.length ? [makeEl("div", "li-head", text), ...entries.flatMap(row)] : []);

  // A subject with many indicators opens when clicked
  const foldedGroup = (name, members) => {
    const button = makeEl("button", "wh-group", name);
    button.append(makeEl("i", "", String(members.length)), makeEl("i", "caret"));
    button.setAttribute("aria-expanded", "false");
    const content = makeEl("div", "wh-members");
    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") === "false";
      button.setAttribute("aria-expanded", String(open));
      content.innerHTML = "";
      if (open) content.append(...members.flatMap(row));
    });
    return [button, content];
  };

  const renderNav = () => {
    nav.innerHTML = "";
    const options = [{ id: "starred", name: "★ Starred", count: starredKeys().length },
      ...THEMES.map(t => ({ ...t, count: own.filter(d => d.theme === t.id).length })).filter(t => t.count)];
    options.forEach(t => {
      const button = makeEl("button", t.id === theme && !input.value.trim() ? "active" : "", t.name);
      button.append(makeEl("i", "", String(t.count)));
      button.addEventListener("click", () => {
        theme = t.id;
        input.value = "";
        render();
      });
      nav.append(button);
    });
  };

  const renderResults = text => {
    const LIMIT = 150;
    const found = searchIndicators(text);
    list.append(...section(`${countText(found.length, "match", "matches")}${found.length > LIMIT ? `, first ${LIMIT}` : ""}`, found.slice(0, LIMIT)));
    const elsewhere = choose ? [] : searchOtherIndicators(text, 6);
    elsewhere.forEach(({ inText, entries }) => {
      list.append(makeEl("div", "li-head", `Only for ${inText}: switches the map`));
      list.append(...entries.map(d => listRow({ name: d.name, note: d.note, run: () => pick(d.key) })));
    });
    if (!found.length && !elsewhere.length) list.append(makeEl("div", "li-note", "No indicator matches: try fewer or different words"));
  };

  const renderTheme = () => {
    if (theme === "starred") {
      const stars = starredEntries();
      list.append(...section("Your starred indicators", stars));
      if (!stars.length) list.append(makeEl("div", "li-note", "Tap a star to keep an indicator at hand"));
      const order = d => 2 * THEMES.findIndex(t => t.id === d.theme) + (d.provider === "owid" ? 1 : 0);
      list.append(...section(level.isRegions ? "More" : "Popular", d3.sort(own.filter(d => d.popular && !stars.includes(d)), order)));
      if (Array.isArray(starred[level.id])) {
        const restore = makeEl("button", "li-link", "Restore the original stars");
        restore.addEventListener("click", () => {
          setStarred(level.id, null);
          render();
        });
        list.append(restore);
      }
      return;
    }
    const entries = own.filter(d => d.theme === theme);
    const popular = entries.filter(d => (level.isRegions ? !d.group : d.popular)); // in the lists of regions, the main ones have no group
    list.append(...section(level.isRegions ? THEMES.find(t => t.id === theme).name : "Popular", popular));
    const groups = d3.groups(entries.filter(d => !popular.includes(d)), d => d.group)
      .sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
    if (level.isRegions) { // few enough to show them all
      groups.forEach(([group, members]) => list.append(...section(group, members)));
      return;
    }
    if (groups.length) list.append(makeEl("div", "li-head", "All, by subject"));
    groups.forEach(([group, members]) => list.append(...foldedGroup(group, members)));
  };

  function render() {
    list.innerHTML = "";
    list.scrollTop = 0;
    renderNav();
    if (input.value.trim()) renderResults(input.value);
    else renderTheme();
  }

  input.addEventListener("input", render);
  listKeys(input, list, closeLists);
  render();
  if (!phone.on) input.focus(); // on phones the keyboard would cover the list
}
