// =========================================================================
// PHONE PANELS — menu, search, "add a chart", chart options, and the frame of the lists (32)
//     One panel at a time, opened from the top row, the "+" button or a card.
// =========================================================================
const phPanel = byId("ph-panel");
const phBackdrop = byId("ph-backdrop");
let panelKind = null;
let panelWatcher = null;

function openPhonePanel(kind, side, fill) {
  if (panelKind === kind) {
    closePhonePanel();
    return;
  }
  closePhonePanel();
  panelKind = kind;
  phPanel.innerHTML = "";
  phPanel.className = `ph-panel ${side}`;
  fill(phPanel);
  phPanel.scrollTop = 0;
  phPanel.getBoundingClientRect(); // start the transition from the closed position
  phPanel.classList.add("open");
  phBackdrop.classList.add("open");
  if (window.CloseWatcher) { // Android: the back gesture closes the panel instead of leaving the page
    panelWatcher = new CloseWatcher();
    panelWatcher.onclose = () => {
      panelWatcher = null;
      closePhonePanel();
    };
  }
}

function closePhonePanel() {
  panelKind = null;
  if (panelWatcher) {
    const watcher = panelWatcher;
    panelWatcher = null;
    watcher.destroy();
  }
  phone.compareWith = null;
  phPanel.classList.remove("open");
  phBackdrop.classList.remove("open", "see-through");
  if (phPanel.contains(document.activeElement)) document.activeElement.blur();
}
phBackdrop.addEventListener("click", closePhonePanel);

function panelRow(title, note, run, { active = false, keepOpen = false, aside = null } = {}) {
  const row = makeEl("button", `ph-row${active ? " active" : ""}`);
  const text = makeEl("span", "ph-row-text");
  text.append(makeEl("b", "", title));
  if (note) text.append(makeEl("small", "", note));
  row.append(text);
  if (aside) row.append(aside);
  row.addEventListener("click", () => {
    if (!keepOpen) closePhonePanel();
    run();
  });
  return row;
}

const panelTitle = text => makeEl("div", "ph-panel-title", text);

// Buttons of which one is active: options = [{ id, label }]
function segmented(options, current, pick) {
  const group = makeEl("div", "ph-segments");
  options.forEach(o => {
    const b = makeEl("button", o.id === current ? "active" : "", o.label);
    b.addEventListener("click", () => {
      group.querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b));
      pick(o.id);
    });
    group.append(b);
  });
  return group;
}

function toggleButton(label, on, change) {
  const b = makeEl("button", `ph-toggle${on ? " active" : ""}`, label);
  b.setAttribute("aria-pressed", String(on));
  b.addEventListener("click", () => {
    const next = !b.classList.contains("active");
    b.classList.toggle("active", next);
    b.setAttribute("aria-pressed", String(next));
    change(next);
  });
  return b;
}

function optionLine(label, ...controls) {
  const line = makeEl("div", "ph-line");
  line.append(makeEl("span", "ph-line-label", label));
  const side = makeEl("div", "ph-line-controls");
  side.append(...controls);
  line.append(side);
  return line;
}

// ---- Places and indicators ----
byId("ph-level").addEventListener("click", openPlaceList);
byId("ph-back").addEventListener("click", () => setLevel("countries"));
byId("ph-metric").addEventListener("click", () => openIndicatorList());

// ---- Menu ----
let installPrompt = null; // offered by Chrome and Edge when the app can be installed
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => { installPrompt = null; });
const isInstalled = () => window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone === true;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent);

const canGoFullScreen = () => !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
async function toggleFullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch (_) {
    showToast("This browser does not allow full screen here");
  }
}

byId("ph-menu").addEventListener("click", () => openPhonePanel("menu", "top right", panel => {
  if (canGoFullScreen()) {
    panel.append(panelRow(document.fullscreenElement ? "Leave full screen" : "Full screen", "Hides the browser bars", toggleFullScreen));
  }
  if (installPrompt) {
    panel.append(panelRow("Install as an app", "Opens from your home screen, without browser bars", () => installPrompt.prompt()));
  } else if (isIos && !isInstalled()) {
    panel.append(panelRow("Add to Home Screen", "Opens like an app, without browser bars", () =>
      showToast("In Safari: Share, then “Add to Home Screen”")));
  }
  panel.append(
    panelRow("Copy link to this view", "Same indicator, year and charts", copyViewLink),
    panelRow(mapMode === "flat" ? "3D globe" : "Flat map (Equal Earth)", "Switch map projection", () => setMapMode(mapMode === "flat" ? "globe" : "flat")),
    panelRow(isDark() ? "Light theme" : "Dark theme", "Switch colour theme", () => setDarkTheme(!isDark())),
    panelRow("Save map as PNG", "Map image with legend and source", exportMapPng),
    panelRow("Save map as SVG", "Sharp at any size, editable", exportMapSvg),
    panelRow(arcsEnabled ? "Hide arcs" : "Show arcs", "Lines from the places to their chart", () => setArcs(!arcsEnabled)),
    panelRow("Reset the globe", "", resetCamera)
  );
  if (sheetCards().length) panel.append(panelRow("Close all charts", "", closeAllWindows));
  panel.append(panelRow("Help and sources", "", openHelp));
}));

// ---- Add a chart ----
document.querySelectorAll(".ph-add").forEach(button => button.addEventListener("click", () => {
  openPhonePanel("add", "bottom", panel => {
    panel.append(
      panelTitle("Add a chart"),
      panelRow(level.isRegions ? "Region chart" : "Country chart", "Search by name, or tap it on the map", () => openPhoneSearch()),
      panelRow("Bubble chart", "Two indicators against each other, over time", () => openBubbleChart()),
      panelRow("Rankings", "Highest and lowest; press play for a race", () => openRankings()),
      panelRow("Distribution", "Spread and medians by region over time", () => openDistribution())
    );
  });
}));

// ---- Search: opens a chart or, for compareWith, adds to that chart ----
byId("ph-search").addEventListener("click", () => openPhoneSearch());

function openPhoneSearch(compareWith = null) {
  if (compareWith && compareWith.countries.length >= MAX_COMPARE) {
    showToast(`A chart holds up to ${MAX_COMPARE} ${level.many}`);
    return;
  }
  openPhonePanel("search", "top search", panel => {
    const head = makeEl("div", "ph-search-head");
    const input = makeEl("input", "li-search");
    input.type = "text";
    input.autocomplete = "off";
    input.enterKeyHint = "search";
    input.placeholder = compareWith ? "Compare with…" : "Place or indicator…";
    input.setAttribute("aria-label", input.placeholder);
    const close = makeEl("button", "li-close", "×");
    close.setAttribute("aria-label", "Close search");
    close.addEventListener("click", closePhonePanel);
    head.append(input, close);
    const list = makeEl("div", "ph-search-list");
    panel.append(head, list);
    const render = () => (compareWith ? renderCompareSearch(list, input.value, compareWith) : renderSearch(list, input.value, closePhonePanel));
    if (!catalogueLoaded && !compareWith) {
      ensureCatalogue().then(() => { if (panel.isConnected) render(); }).catch(() => {});
    }
    input.addEventListener("input", render);
    listKeys(input, list, closePhonePanel);
    render();
    requestAnimationFrame(() => input.focus());
  });
  phone.compareWith = compareWith;
  phBackdrop.classList.toggle("see-through", !!compareWith); // the map stays tappable
}

// Only places of the current list can join a chart
function renderCompareSearch(list, query, chart) {
  const add = iso3 => {
    closePhonePanel();
    addPlaceToChart(chart, iso3);
    focusLater(iso3, true);
  };
  const isNew = iso3 => !chart.countries.includes(iso3);
  list.innerHTML = "";
  if (!query.trim()) {
    list.append(makeEl("div", "li-note", `Search, or tap a ${level.one} on the map`));
    const ideas = comparisonIdeas(chart);
    if (ideas.length) list.append(makeEl("div", "li-head", "Groups of countries"), placeChips(ideas, add), makeEl("div", "li-head", "Countries"));
    list.append(placeChips(level.featured.filter(isNew), add));
    return;
  }
  const found = searchCountries(query, 30).filter(c => isNew(c.iso3));
  if (!found.length) list.append(makeEl("div", "li-note", `No matching ${level.one}`));
  list.append(...found.map(c => {
    const pt = pointAt(chart.metric, c.iso3, viewYear);
    return searchRow({
      name: c.name, detail: placeDetail(c.iso3), value: pt ? chart.metric.fmtShort(pt.value) : "—", run: () => add(c.iso3)
    });
  }));
}

// ---- Options of one chart ----
function eventToggles() {
  const flip = (box, on) => {
    box.checked = on;
    onEventsChanged();
  };
  return optionLine("Events",
    toggleButton("Global", evGlobalBox.checked, on => flip(evGlobalBox, on)),
    toggleButton("Local crises", evLocalBox.checked, on => flip(evLocalBox, on)));
}

function placeList(st, panel) {
  const m = st.metric;
  const list = makeEl("div", "ph-places");
  st.countries.forEach(iso3 => {
    const pt = pointAt(m, iso3, viewYear);
    const entry = store.get(m.dataKey).get(iso3);
    const row = makeEl("div", "ph-place");
    const swatch = makeEl("i", "ph-swatch");
    swatch.style.background = seriesColor(st, iso3);
    const text = makeEl("span", "ph-row-text");
    text.append(makeEl("b", "", placeName(iso3)));
    if (entry) {
      const f = footerParts(m, entry);
      text.append(makeEl("small", "", m.footer === "peak" ? f.right : `${f.right} since ${entry.first.year}`));
    }
    row.append(swatch, text, makeEl("span", "ph-row-value", pt ? `${m.fmtShort(pt.value)} ’${String(pt.year).slice(-2)}` : "no data"));
    if (st.countries.length > 1) {
      const remove = makeEl("button", "ph-remove", "×");
      remove.setAttribute("aria-label", `Remove ${placeName(iso3)}`);
      remove.addEventListener("click", () => {
        removeCountryFromWindow(st, iso3);
        refreshOptions(st);
      });
      row.append(remove);
    }
    list.append(row);
  });
  panel.append(list);
}

function indicatorGrid(st, panel) {
  const grid = makeEl("div", "ph-indicators");
  offeredMetrics(st.metric).forEach(({ m, key, isLoaded }) => {
    const pt = isLoaded && pointAt(m, st.countries[0], viewYear);
    const cell = makeEl("button", m === st.metric ? "active" : "");
    cell.append(makeEl("small", "", m.tab), makeEl("b", "", !isLoaded ? "···" : pt ? m.fmtShort(pt.value) : "—"));
    cell.addEventListener("click", async () => {
      await showIndicator(key);
      refreshOptions(st);
    });
    grid.append(cell);
  });
  const more = makeEl("button", "li-link", "All indicators…");
  more.addEventListener("click", () => openIndicatorList());
  panel.append(grid, more);
}

function bubbleOptions(st, panel) {
  const axis = (letter, key, log) => {
    const original = st.el.querySelector(key);
    const select = original.cloneNode(true); // same choices; the desktop control does the work
    select.className = "ph-select";
    select.value = original.value;
    select.setAttribute("aria-label", `${letter} axis`);
    select.addEventListener("change", () => {
      original.value = select.value;
      original.dispatchEvent(new Event("change"));
      refreshOptions(st);
    });
    const logButton = st.el.querySelector(log);
    const toggle = toggleButton("log", logButton.classList.contains("active"), () => logButton.click());
    toggle.disabled = logButton.disabled;
    return optionLine(letter, select, toggle);
  };
  panel.append(axis("Y", ".bx-y", ".bx-ylog"), axis("X", ".bx-x", ".bx-xlog"));
  if ([st.xKey, st.yKey].some(key => METRIC_BY_KEY.get(key).variants)) {
    panel.append(optionLine("GDP in", segmented(GDP_MEASURES, gdpMeasure, setGdpMeasure)));
  }
  const click = key => () => {
    st.el.querySelector(key).click();
    refreshOptions(st);
  };
  panel.append(optionLine("Trend line", ...(st.trend ? [toggleButton("By population", st.weighted, click(".bx-weighted"))] : []),
    toggleButton("Show", st.trend, click(".bx-trend"))));
}

function rankOptions(st, panel) {
  [["Region", ".rk-region"], ...(level.isRegions ? [] : [["Population", ".rk-pop"]])].forEach(([label, key]) => {
    const original = st.el.querySelector(key);
    const select = original.cloneNode(true); // same choices; the desktop control does the work
    select.className = "ph-select";
    select.value = original.value;
    select.addEventListener("change", () => {
      original.value = select.value;
      original.dispatchEvent(new Event("change"));
    });
    panel.append(optionLine(label, select));
  });
}

function fillOptions(st, panel) {
  const m = st.metric;
  panel.append(panelTitle(st.kind ? st.nameEl.textContent : st.countries.map(placeName).join(" · ")));
  if (st.kind === "bubble") {
    bubbleOptions(st, panel);
  } else if (st.kind === "rank") {
    rankOptions(st, panel);
  } else if (st.kind === "dist") {
    const log = st.el.querySelector(".dst-log");
    if (!log.disabled) panel.append(optionLine("Scale", segmented(LIN_LOG, st.view.isLog ? "log" : "lin", id => {
      if ((id === "log") !== st.view.isLog) log.click();
      refreshOptions(st);
    })));
  } else if (!st.kind) {
    placeList(st, panel);
    if (st.countries.length === 1) indicatorGrid(st, panel);
    if (chartModesFor(st).length > 1) {
      panel.append(optionLine("Scale", segmented(chartModesFor(st), chartModeOf(st), id => {
        st.modes[m.key] = id;
        renderPopup(st, false);
      })));
    }
    if (m.variants) panel.append(optionLine("GDP in", segmented(GDP_MEASURES, gdpMeasure, id => {
      setGdpMeasure(id);
      refreshOptions(st);
    })));
    panel.append(eventToggles());
  }
  const downloads = [["PNG", exportPng], ["SVG", exportSvg], ["CSV", exportCsv]];
  if (st.kind) downloads.unshift(["Video or GIF", openVideo]);
  panel.append(optionLine("Download", ...downloads.map(([label, run]) => {
    const button = makeEl("button", "ph-toggle", label);
    button.addEventListener("click", () => run(st));
    return button;
  })));
}

function openChartOptions(st) {
  openPhonePanel(`options-${st.id}`, "bottom", panel => fillOptions(st, panel));
}

function refreshOptions(st) {
  if (panelKind !== `options-${st.id}`) return;
  if (!st.el.isConnected) {
    closePhonePanel();
    return;
  }
  const scroll = phPanel.scrollTop;
  phPanel.innerHTML = "";
  fillOptions(st, phPanel);
  phPanel.scrollTop = scroll;
}

// Everything the phone layout needs is defined now
updatePhoneMode();
// Safari updates these only after the "resize" event
[phoneQuery, touchQuery].forEach(query => query.addEventListener("change", onScreenChange));
