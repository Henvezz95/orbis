// =========================================================================
// CUSTOM INDICATOR — any World Development Indicator, downloaded live
//     The catalogue (code, name, topics) is embedded; data and source credits
//     come from the World Bank API when an indicator is picked.
// =========================================================================
const WDI_TOPICS = BUNDLE.wdi.topics;
const WDI = BUNDLE.wdi.list.map(([code, name, topics]) => ({
  code, name, topics, search: `${name} ${code}`.toLowerCase()
}));
const WDI_BY_CODE = new Map(WDI.map(d => [d.code, d]));
const PICKER_PRESETS = [
  "SP.POP.TOTL", "SP.POP.GROW", "SP.URB.TOTL.IN.ZS", "SP.POP.65UP.TO.ZS", "SM.POP.NETM",
  "SP.DYN.CBRT.IN", "SP.DYN.IMRT.IN", "SH.STA.MMRT", "SP.ADO.TFRT", "SP.DYN.LE00.FE.IN",
  "SL.TLF.CACT.FE.ZS", "SL.UEM.TOTL.ZS", "FP.CPI.TOTL.ZG", "NY.GDP.MKTP.KD.ZG", "SI.POV.GINI",
  "SI.POV.DDAY", "IT.NET.USER.ZS", "EG.ELC.ACCS.ZS", "EN.GHG.CO2.PC.CE.AR5", "SH.XPD.CHEX.PC.CD",
  "SG.GEN.PARL.ZS", "SE.TER.ENRR"
].filter(code => WDI_BY_CODE.has(code));
const customDefs = new Map([[POPULATION_DEF.code, POPULATION_DEF]]); // loaded indicators

const pickerEl = document.getElementById("picker");
const pickerSearch = document.getElementById("picker-search");
const pickerTopic = document.getElementById("picker-topic");
const pickerStatus = document.getElementById("picker-status");
const pickerList = document.getElementById("picker-list");
let pickerBusy = false;
let pickerKbIndex = -1;

pickerTopic.innerHTML = `<option value="">All topics</option>` +
  WDI_TOPICS.map((t, i) => `<option value="${i}">${t}</option>`).join("");

function topicText(d) {
  return d.topics.map(i => WDI_TOPICS[i]).join(", ") || "Other";
}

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
  meta.textContent = `${d.code} · ${topicText(d)}${customDefs.has(d.code) ? " · loaded" : ""}`;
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
  const topic = pickerTopic.value === "" ? null : +pickerTopic.value;
  const tokens = q.split(/\s+/).filter(Boolean);
  pickerList.innerHTML = "";
  pickerKbIndex = -1;

  if (!tokens.length && topic === null) {
    pickerList.appendChild(section("POPULAR"));
    PICKER_PRESETS.forEach(code => pickerList.appendChild(pickerRow(WDI_BY_CODE.get(code))));
    if (!pickerBusy) setPickerStatus(`${WDI.length.toLocaleString("en-US")} indicators · type to search, or pick a topic`);
    return;
  }
  let matches = WDI.filter(d => (topic === null || d.topics.includes(topic)) &&
    tokens.every(t => d.search.includes(t)));
  if (q) {
    // Rank: name starts with the query, then popular indicators, then alphabetical (stable)
    const rank = d => (d.name.toLowerCase().startsWith(q) ? 0 : 2) + (PICKER_PRESETS.includes(d.code) ? 0 : 1);
    matches.sort((a, b) => rank(a) - rank(b));
  }
  const LIMIT = 200;
  pickerList.appendChild(section(`${matches.length} MATCH${matches.length === 1 ? "" : "ES"}${matches.length > LIMIT ? ` · FIRST ${LIMIT}` : ""}`));
  matches.slice(0, LIMIT).forEach(d => pickerList.appendChild(pickerRow(d)));
  if (!matches.length) {
    const empty = section("No indicator matches — try fewer or different words");
    pickerList.appendChild(empty);
  }
  if (!pickerBusy) setPickerStatus("Click an indicator to load it on the globe and in every window");
}

function openPicker() {
  // Start fresh each time: popular list, all topics
  pickerSearch.value = "";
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
function splitNameUnit(name) {
  const idx = name.indexOf(" (");
  if (idx < 0) return { label: name, unit: "" };
  const unit = name.slice(idx + 1).trim().replace(/^\(/, "").replace(/\)$/, "").replace(/\)\s*\(/g, "; ");
  return { label: name.slice(0, idx), unit };
}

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

function inferDisplay(unit, values) {
  const isPct = /%/.test(unit);
  const isUsd = /US\$/.test(unit);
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
  } else if (lo > 0 && hi / lo > 30) {
    color = { type: "log", domain: [lo, hi], interpolator: d3.interpolatePuBuGn, t0: 0.1 };
    legendTicks = yTicksFor(d3.scaleLog().domain([lo, hi]), true).slice(0, 6);
  } else {
    const d = lo === hi ? [lo - 1, hi + 1] : [lo, hi];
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

async function fetchIndicator(code) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  const base = "https://api.worldbank.org/v2";
  try {
    const [dataResp, metaResp] = await Promise.all([
      fetch(`${base}/country/all/indicator/${encodeURIComponent(code)}?format=json&per_page=20000&date=1960:2025`, { signal: controller.signal }),
      fetch(`${base}/indicator/${encodeURIComponent(code)}?format=json`, { signal: controller.signal }).catch(() => null)
    ]);
    if (!dataResp.ok) throw new Error(`the World Bank API answered HTTP ${dataResp.status}`);
    const json = await dataResp.json();
    if (!Array.isArray(json) || !Array.isArray(json[1])) {
      const msg = json && json[0] && json[0].message && json[0].message[0] && json[0].message[0].value;
      throw new Error(msg || "the World Bank API returned no data");
    }
    let meta = null;
    try {
      if (metaResp && metaResp.ok) meta = ((await metaResp.json())[1] || [])[0] || null;
    } catch (_) {
      meta = null;
    }
    return { rows: json[1], meta };
  } catch (err) {
    if (err.name === "AbortError") throw new Error("the request timed out");
    if (err instanceof TypeError) throw new Error("the World Bank API could not be reached (offline or blocked)");
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildCustomDef(code, rows, meta) {
  const grouped = new Map();
  rows.forEach(row => {
    const iso3 = row.countryiso3code;
    if (!iso3 || row.value === null || row.value === undefined || !countryNames.has(iso3)) return;
    const year = parseInt(row.date, 10);
    if (isNaN(year)) return;
    if (!grouped.has(iso3)) grouped.set(iso3, []);
    grouped.get(iso3).push({ year, value: Number(row.value) });
  });
  const map = new Map();
  grouped.forEach((pts, iso3) => {
    const entry = buildEntry(iso3, pts, "live");
    if (entry) map.set(iso3, entry);
  });
  const countryCount = Array.from(map.keys()).filter(k => k !== WORLD).length;
  if (countryCount < 5) throw new Error(`only ${countryCount} countries have data for this indicator`);

  const catalogueName = (WDI_BY_CODE.get(code) || {}).name;
  const name = (meta && meta.name) || catalogueName || code;
  const { label, unit } = splitNameUnit(name);
  const latestValues = Array.from(map.entries()).filter(([k]) => k !== WORLD).map(([, e]) => e.latest.value);
  const display = inferDisplay(unit, latestValues);
  const org = meta && meta.sourceOrganization
    ? meta.sourceOrganization.replace(/\s*,?\s*uri:\s*\S+/gi, "").replace(/\s+/g, " ").replace(/[,;\s]+$/, "").trim()
    : "";
  const dataKey = `wb:${code}`;

  store.set(dataKey, map);
  recomputeYearRange(dataKey);
  colorScales.set(dataKey, makeColorScale(display.color));
  liveState.set(dataKey, "live");

  return {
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
    sourceText: `World Bank WDI ${code}${org ? ` — ${org.length > 90 ? `${org.slice(0, 89)}…` : org}` : ""}`,
    countryCount
  };
}

function setCustomIndicator(def, activate = true) {
  customDef = def;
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
  if (customDefs.has(code)) {
    setCustomIndicator(customDefs.get(code));
    closePicker();
    return;
  }
  const entry = WDI_BY_CODE.get(code);
  pickerBusy = true;
  pickerEl.classList.add("busy");
  setPickerStatus(`Loading “${entry ? entry.name : code}” from the World Bank…`, "loading");
  try {
    const { rows, meta } = await fetchIndicator(code);
    const def = buildCustomDef(code, rows, meta);
    customDefs.set(code, def);
    pickerBusy = false;
    pickerEl.classList.remove("busy");
    setCustomIndicator(def);
    closePicker();
  } catch (err) {
    pickerBusy = false;
    pickerEl.classList.remove("busy");
    setPickerStatus(`Couldn't load this indicator: ${err.message}.`, "error");
  }
}

pickerSearch.addEventListener("input", renderPickerList);
pickerTopic.addEventListener("change", renderPickerList);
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
