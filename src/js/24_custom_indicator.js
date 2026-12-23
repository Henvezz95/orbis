// =========================================================================
// CUSTOM INDICATOR — picker window, and turning loaded values into a metric
// =========================================================================
const customDefs = new Map([[POPULATION_DEF.code, POPULATION_DEF]]); // loaded indicators

const pickerEl = document.getElementById("picker");
const pickerSearch = document.getElementById("picker-search");
const pickerTopic = document.getElementById("picker-topic");
const pickerSource = document.getElementById("picker-source");
const pickerStatus = document.getElementById("picker-status");
const pickerList = document.getElementById("picker-list");
let pickerBusy = false;
let pickerKbIndex = -1;

pickerTopic.innerHTML = `<option value="">All topics</option>` +
  TOPICS.map(t => `<option>${t}</option>`).join("");
pickerSource.innerHTML = `<option value="">All sources</option>` +
  Object.entries(SOURCES).map(([key, src]) => `<option value="${key}">${src.name}</option>`).join("");

function setPickerStatus(text, kind = "") {
  pickerStatus.textContent = text;
  pickerStatus.className = "picker-status" + (kind ? ` ${kind}` : "");
}

function pickerRow(d) {
  const row = document.createElement("div");
  row.className = "pk-row" + (d.code === customDef.code ? " current" : "");
  row.dataset.code = d.code;
  const name = document.createElement("div");
  name.className = "pk-name";
  name.textContent = d.name;
  const meta = document.createElement("div");
  meta.className = "pk-meta";
  meta.textContent = `${d.detail}${customDefs.has(d.code) ? " · loaded" : ""}`;
  row.append(name, meta);
  row.addEventListener("click", () => chooseIndicator(d.code));
  return row;
}

function section(text) {
  const el = document.createElement("div");
  el.className = "pk-section";
  el.textContent = text;
  return el;
}

function renderPickerList() {
  const q = pickerSearch.value.trim().toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  const topic = pickerTopic.value;
  const source = pickerSource.value;
  pickerList.innerHTML = "";
  pickerKbIndex = -1;

  if (!tokens.length && !topic) {
    Object.entries(SOURCES).filter(([key]) => !source || key === source).forEach(([key, src]) => {
      const popular = CATALOGUE.filter(d => d.source === key && d.popular);
      pickerList.appendChild(section(`POPULAR · ${src.name.toUpperCase()}`));
      popular.forEach(d => pickerList.appendChild(pickerRow(d)));
    });
    const count = CATALOGUE.filter(d => !source || d.source === source).length;
    if (!pickerBusy) setPickerStatus(`${count.toLocaleString("en-US")} indicators · type to search, or pick a topic`);
    return;
  }
  const matches = CATALOGUE.filter(d => (!topic || d.topics.includes(topic)) && (!source || d.source === source) &&
    tokens.every(t => d.search.includes(t)));
  // Rank: name starts with the query, then popular, then the curated source, then alphabetical (stable)
  const rank = d => (q && d.name.toLowerCase().startsWith(q) ? 0 : 4) + (d.popular ? 0 : 2) + (d.source === "owid" ? 0 : 1);
  matches.sort((a, b) => rank(a) - rank(b));
  const LIMIT = 200;
  pickerList.appendChild(section(`${matches.length} MATCH${matches.length === 1 ? "" : "ES"}${matches.length > LIMIT ? ` · FIRST ${LIMIT}` : ""}`));
  matches.slice(0, LIMIT).forEach(d => pickerList.appendChild(pickerRow(d)));
  if (!matches.length) pickerList.appendChild(section("No indicator matches — try fewer or different words"));
  if (!pickerBusy) setPickerStatus("Click an indicator to load it on the globe and in every window");
}

function openPicker() {
  // Start fresh each time: popular list, all sources and topics
  pickerSearch.value = "";
  pickerSource.value = "";
  pickerTopic.value = "";
  pickerEl.classList.add("open");
  renderPickerList();
  pickerSearch.focus();
}

function closePicker() {
  if (pickerBusy) return;
  pickerEl.classList.remove("open");
}

// ---- Turning downloaded values into a displayable metric ----
function plainNumber(v) {
  const a = Math.abs(v);
  if (a >= 1e4) return fmtCompact(v);
  if (a >= 100) return d3.format(",.0f")(v);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return d3.format(".2~r")(v); // two significant digits below 1
}

function axisNumber(v) {
  return Math.abs(v) >= 1e4 ? fmtCompactAxis(v) : fmtTrim(+v.toPrecision(3));
}

// format: "percent", "dollar" or "number"
function inferDisplay(format, values) {
  const isPct = format === "percent";
  const isUsd = format === "dollar";
  const sorted = values.slice().sort(d3.ascending);
  const lo = d3.quantileSorted(sorted, 0.05);
  const hi = d3.quantileSorted(sorted, 0.95);
  const min = sorted[0];

  let color;
  let legendTicks;
  if (lo < 0 && hi > 0) {
    const m = Math.max(-lo, hi);
    color = { type: "diverging", domain: [-m, 0, m], interpolator: d3.interpolateRdBu, t0: 0 };
    legendTicks = d3.scaleLinear().domain([-m, m]).ticks(4);
  } else if (min >= 0 && lo > 0 && hi / lo > 30) {
    color = { type: "log", domain: [lo, hi], interpolator: d3.interpolatePuBuGn, t0: 0.1 };
    legendTicks = yTicksFor(d3.scaleLog().domain([lo, hi]), true).slice(0, 6);
  } else {
    const max = sorted[sorted.length - 1];
    // Mostly identical values (often zeros): fall back to the full range
    const d = lo !== hi ? [lo, hi] : min !== max ? [min, max] : [min, min + 1];
    color = { type: "linear", domain: d, interpolator: d3.interpolatePuBuGn, t0: 0.1 };
    legendTicks = d3.scaleLinear().domain(d).ticks(4);
  }

  const fmt = isUsd ? (v => fmtCompact(v, "$")) : isPct ? (v => `${plainNumber(v)}%`) : plainNumber;
  const fmtAxis = isUsd ? (v => fmtCompactAxis(v, "$")) : isPct ? (v => `${axisNumber(v)}%`) : axisNumber;
  const maxAbs = d3.max(values, v => Math.abs(v));
  return {
    color,
    legendTicks,
    fmt,
    fmtAxis,
    allowNegative: min < 0,
    chartModes: color.type === "log"
      ? [{ id: "lin", label: "Lin" }, { id: "log", label: "Log" }]
      : [{ id: "auto", label: "Auto" }, { id: "lin", label: "From 0" }],
    deltaDigits: maxAbs < 10 ? 2 : maxAbs < 1000 ? 1 : 0,
    deltaUnit: isPct ? " pts" : ""
  };
}

async function loadCustomDef(code) {
  if (customDefs.has(code)) return customDefs.get(code);
  const entry = CATALOGUE_BY_CODE.get(code);
  const source = SOURCES[entry.source];
  const { points, label, unit, format, credit } = await source.load(entry);

  const map = new Map();
  points.forEach((pts, iso3) => {
    const series = buildEntry(iso3, pts, "live");
    if (series) map.set(iso3, series);
  });
  const latestValues = Array.from(map.entries()).filter(([k]) => k !== WORLD).map(([, e]) => e.latest.value);
  if (latestValues.length < 5) throw new Error(`only ${latestValues.length} countries have data for this indicator`);

  const display = inferDisplay(format, latestValues);
  // The full history may go below zero even if the latest values do not
  display.allowNegative = Array.from(map.values()).some(e => e.min.value < 0);
  const dataKey = `custom:${code}`;
  store.set(dataKey, map);
  recomputeYearRange(dataKey);
  colorScales.set(dataKey, makeColorScale(display.color));
  liveState.set(dataKey, "live");

  const def = {
    code,
    embedded: false,
    dataKey,
    scale: 1,
    wbCode: null, // already live
    tab: label,
    label,
    short: label.toUpperCase(),
    cmpShort: "CUSTOM",
    unit: unit || "value",
    unitShort: unit ? (unit.length > 26 ? `${unit.slice(0, 25)}…` : unit) : "value",
    ...display,
    fmtShort: display.fmt,
    footer: "since",
    goodDir: null,
    worldLine: map.has(WORLD),
    worldLabel: "World",
    sourceText: credit,
    liveLabel: `Live ${source.name}`
  };
  customDefs.set(code, def);
  return def;
}

function setCustomIndicator(def, activate = true) {
  customDef = def;
  if (activate) setLevel("countries");
  refreshCustomTab();
  if (activeMetric !== CUSTOM_METRIC) {
    if (activate) setMetric(CUSTOM_METRIC);
    else {
      openWindows.forEach(st => updatePopupValues(st));
      toolWindows.forEach(st => st.onMetric && st.onMetric());
    }
    return;
  }
  if (viewYear !== null) {
    const [y0, y1] = yearRange.get(CUSTOM_METRIC.dataKey);
    viewYear = Math.max(y0, Math.min(y1, viewYear));
  }
  renderLegend();
  refreshViews();
  openWindows.forEach(st => {
    if (st.metric === CUSTOM_METRIC) renderPopup(st, true);
  });
  toolWindows.forEach(st => st.onMetric && st.onMetric());
  updateStatus();
}

async function chooseIndicator(code) {
  if (pickerBusy) return;
  const entry = CATALOGUE_BY_CODE.get(code);
  pickerBusy = true;
  pickerEl.classList.add("busy");
  setPickerStatus(`Loading “${entry.name}” from ${SOURCES[entry.source].name}…`, "loading");
  let def = null;
  try {
    def = await loadCustomDef(code);
  } catch (err) {
    setPickerStatus(`Couldn't load this indicator: ${err.message}.`, "error");
  }
  pickerBusy = false;
  pickerEl.classList.remove("busy");
  if (!def) return;
  setCustomIndicator(def);
  closePicker();
}

pickerSearch.addEventListener("input", renderPickerList);
pickerTopic.addEventListener("change", renderPickerList);
pickerSource.addEventListener("change", renderPickerList);
pickerSearch.addEventListener("keydown", e => {
  const rows = Array.from(pickerList.querySelectorAll(".pk-row"));
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!rows.length) return;
    pickerKbIndex = (pickerKbIndex + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
    rows.forEach((r, i) => r.classList.toggle("kb", i === pickerKbIndex));
    rows[pickerKbIndex].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") {
    const row = rows[Math.max(0, pickerKbIndex)];
    if (row) chooseIndicator(row.dataset.code);
  } else if (e.key === "Escape") {
    closePicker();
  }
});
document.getElementById("picker-close").addEventListener("click", closePicker);
document.addEventListener("pointerdown", e => {
  if (!pickerEl.classList.contains("open")) return;
  if (e.target.closest("#picker, .custom-tab, .custom-change")) return;
  closePicker();
});
