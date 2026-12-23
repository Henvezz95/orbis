// =========================================================================
// PHONE PANELS — level, metric, menu, search, "add a chart" and chart options
//     One panel at a time, opened from the top row, the "+" button or a card.
// =========================================================================
const phPanel = byId("ph-panel");
const phBackdrop = byId("ph-backdrop");
let panelKind = null;

function makeEl(tag, className, content = "") {
  const node = document.createElement(tag);
  node.className = className;
  if (content instanceof Node) node.append(content);
  else node.textContent = content;
  return node;
}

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
}

function closePhonePanel() {
  panelKind = null;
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

// ---- Level and metric ----
byId("ph-level").addEventListener("click", () => openPhonePanel("level", "top", panel => {
  panel.append(
    panelRow("World", "Countries, since 1960", () => setLevel("countries"), { active: !level.isRegions }),
    panelRow("Europe’s regions", "About 300 regions, from Eurostat", () => setLevel("regions"), { active: level.isRegions })
  );
}));

byId("ph-metric").addEventListener("click", () => openPhonePanel("metric", "top", panel => {
  level.metrics.forEach((m, i) => {
    let aside = null;
    if (m.custom) {
      aside = makeEl("span", "ph-row-action", "Change…");
      aside.addEventListener("click", e => {
        e.stopPropagation();
        closePhonePanel();
        openPicker();
      });
    }
    panel.append(panelRow(
      m.custom ? customDef.label : m.label,
      m.custom ? "Custom: any of ~1,600 indicators" : m.unitShort,
      () => (m.custom && activeMetric === m ? openPicker() : setMetric(m)),
      { active: m === activeMetric, aside }
    ));
    const lastVariant = m.variants && !(level.metrics[i + 1] && level.metrics[i + 1].variants);
    if (lastVariant) panel.append(optionLine("GDP in", segmented(GDP_MEASURES, gdpMeasure, setGdpMeasure)));
  });
  const active = panel.querySelector(".ph-row.active");
  if (active) requestAnimationFrame(() => active.scrollIntoView({ block: "nearest" }));
}));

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
    panelRow("Copy link to this view", "Same metric, year and charts", copyViewLink),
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
      panelRow(level.isRegions ? "Region chart" : "Country chart", "Search by name", () => openPhoneSearch()),
      panelRow("Bubble chart", "Two metrics against each other, over time", () => openBubbleChart()),
      panelRow("Rankings", "Highest and lowest; press play for a race", () => openRankings())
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
    const input = makeEl("input", "ph-search-input");
    input.type = "text";
    input.autocomplete = "off";
    input.enterKeyHint = "search";
    input.placeholder = compareWith ? `Compare with…` : `Search a ${level.one}…`;
    input.setAttribute("aria-label", input.placeholder);
    const close = makeEl("button", "ph-search-close", "×");
    close.setAttribute("aria-label", "Close search");
    close.addEventListener("click", closePhonePanel);
    head.append(input, close);
    const list = makeEl("div", "ph-search-list");
    const note = compareWith ? makeEl("div", "ph-search-note", `Search, or tap a ${level.one} on the map`) : "";
    panel.append(head, note, list);

    const pick = iso3 => {
      const target = phone.compareWith;
      closePhonePanel();
      if (target) addPlaceToChart(target, iso3);
      else openCountryWindow(iso3);
      focusLater(iso3, !!target);
    };
    const render = () => {
      const query = input.value;
      const taken = compareWith ? compareWith.countries : [];
      list.innerHTML = "";
      if (!query.trim()) {
        const chips = makeEl("div", "ph-chips");
        level.featured.filter(id => hasAnyData(id) && !taken.includes(id)).forEach(id => {
          const chip = makeEl("button", "ph-chip", placeName(id));
          chip.addEventListener("click", () => pick(id));
          chips.append(chip);
        });
        list.append(chips);
        return;
      }
      const found = searchCountries(query, 30).filter(c => !taken.includes(c.iso3));
      if (!found.length) list.append(makeEl("div", "ph-search-note", `No matching ${level.one}`));
      found.forEach(c => {
        const pt = pointAt(activeMetric, c.iso3, viewYear);
        const row = makeEl("button", "ph-row");
        row.dataset.iso = c.iso3;
        const text = makeEl("span", "ph-row-text");
        text.append(makeEl("b", "", c.name));
        if (level.isRegions) text.append(makeEl("small", "", level.parentName(c.iso3)));
        row.append(text, makeEl("span", "ph-row-value", pt ? activeMetric.fmtShort(pt.value) : "—"));
        row.addEventListener("click", () => pick(c.iso3));
        list.append(row);
      });
    };
    input.addEventListener("input", render);
    input.addEventListener("keydown", e => {
      const first = list.querySelector(".ph-row");
      if (e.key === "Enter" && first) first.click();
    });
    render();
    requestAnimationFrame(() => input.focus());
  });
  phone.compareWith = compareWith;
  phBackdrop.classList.toggle("see-through", !!compareWith); // the map stays tappable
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
  level.metrics.forEach(m => {
    const pt = pointAt(m, st.countries[0], viewYear);
    const cell = makeEl("button", m === st.metric ? "active" : "");
    cell.append(makeEl("small", "", m.custom ? customDef.label : m.tab), makeEl("b", "", pt ? m.fmtShort(pt.value) : "—"));
    cell.addEventListener("click", () => {
      setMetric(m);
      refreshOptions(st);
    });
    grid.append(cell);
  });
  panel.append(grid);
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
  panel.append(optionLine("Trend line", toggleButton("Show", st.trend, () => st.el.querySelector(".bx-trend").click())));
}

function fillOptions(st, panel) {
  const m = st.metric;
  panel.append(panelTitle(st.kind ? st.nameEl.textContent : st.countries.map(placeName).join(" · ")));
  if (st.kind === "bubble") {
    bubbleOptions(st, panel);
  } else if (!st.kind) {
    placeList(st, panel);
    if (st.countries.length === 1) indicatorGrid(st, panel);
    if (m.chartModes.length > 1) {
      panel.append(optionLine("Scale", segmented(m.chartModes, st.modes[m.key] || m.chartModes[0].id, id => {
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
  const png = makeEl("button", "ph-toggle", "PNG image");
  const csv = makeEl("button", "ph-toggle", "CSV data");
  png.addEventListener("click", () => exportPng(st));
  csv.addEventListener("click", () => exportCsv(st));
  panel.append(optionLine("Download", png, csv));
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
