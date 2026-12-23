// =========================================================================
// INDICATOR CATALOGUE — what the Custom picker offers, and how each source loads
//    World Bank: every World Development Indicator (name and code only).
//    Our World in Data: charts checked by scripts/prepare_owid.py.
//    Values are downloaded when an indicator is picked. load() returns
//    { points: Map(iso3 -> [{ year, value }]), label, unit, format, credit }.
//    Missing values are left out, never turned into zeros.
// =========================================================================
const WB_POPULAR = new Set([
  "SP.POP.TOTL", "SP.POP.GROW", "SP.URB.TOTL.IN.ZS", "SP.POP.65UP.TO.ZS", "SM.POP.NETM",
  "SP.DYN.CBRT.IN", "SP.DYN.IMRT.IN", "SH.STA.MMRT", "SP.ADO.TFRT", "SP.DYN.LE00.FE.IN",
  "SL.TLF.CACT.FE.ZS", "SL.UEM.TOTL.ZS", "FP.CPI.TOTL.ZG", "NY.GDP.MKTP.KD.ZG", "SI.POV.GINI",
  "SI.POV.DDAY", "IT.NET.USER.ZS", "EG.ELC.ACCS.ZS", "EN.GHG.CO2.PC.CE.AR5", "SH.XPD.CHEX.PC.CD",
  "SG.GEN.PARL.ZS", "SE.TER.ENRR"
]);
const OWID_CODES = { OWID_KOS: "XKX", OWID_WRL: WORLD };
const NUMBER_PATTERN = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;

async function download(url, sourceName) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`${sourceName} answered HTTP ${resp.status}`);
    return await resp.text();
  } catch (err) {
    if (err.name === "AbortError") throw new Error("the request timed out");
    if (err instanceof TypeError) throw new Error(`${sourceName} could not be reached (offline or blocked)`);
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function addPoint(points, iso3, year, value) {
  if (!countryNames.has(iso3) || !(year >= FIRST_DATA_YEAR && year <= LAST_DATA_YEAR) || !Number.isFinite(value)) return;
  if (!points.has(iso3)) points.set(iso3, []);
  points.get(iso3).push({ year, value });
}

// "Unemployment (% of labor force)" -> label and unit
function splitNameUnit(name) {
  const idx = name.indexOf(" (");
  if (idx < 0) return { label: name, unit: "" };
  const unit = name.slice(idx + 1).trim().replace(/^\(/, "").replace(/\)$/, "").replace(/\)\s*\(/g, "; ");
  return { label: name.slice(0, idx), unit };
}

function shorten(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

async function loadWorldBank(entry) {
  const base = "https://api.worldbank.org/v2";
  const id = encodeURIComponent(entry.code);
  const [dataText, metaText] = await Promise.all([
    download(`${base}/country/all/indicator/${id}?format=json&per_page=20000&date=${FIRST_DATA_YEAR}:${LAST_DATA_YEAR}`, "the World Bank"),
    download(`${base}/indicator/${id}?format=json`, "the World Bank").catch(() => null)
  ]);
  let json;
  try {
    json = JSON.parse(dataText);
  } catch (_) {
    throw new Error("the World Bank sent an unreadable answer");
  }
  if (!Array.isArray(json) || !Array.isArray(json[1])) {
    const msg = json && json[0] && json[0].message && json[0].message[0] && json[0].message[0].value;
    throw new Error(msg || "the World Bank returned no data");
  }
  let meta = {};
  try {
    meta = JSON.parse(metaText)[1][0] || {};
  } catch (_) {
    // The credit then shows only the indicator code
  }

  const points = new Map();
  json[1].forEach(row => {
    if (typeof row.value === "number") addPoint(points, row.countryiso3code, +row.date, row.value);
  });
  const { label, unit } = splitNameUnit(meta.name || entry.name);
  const org = (meta.sourceOrganization || "")
    .replace(/\s*,?\s*uri:\s*\S+/gi, "").replace(/\s+/g, " ").replace(/[,;\s]+$/, "").trim();
  return {
    points,
    label,
    unit,
    format: /%/.test(unit) ? "percent" : /US\$/.test(unit) ? "dollar" : "number",
    credit: `World Bank WDI ${entry.code}${org ? ` — ${shorten(org, 90)}` : ""}`
  };
}

function parseOwidCsv(text, column) {
  const rows = d3.csvParseRows(text);
  const header = rows.shift() || [];
  const col = header.indexOf(column);
  if (col < 3 || header[1].toLowerCase() !== "code" || header[2].toLowerCase() !== "year") {
    throw new Error("Our World in Data has changed this chart's format; it should work again after the next monthly refresh");
  }
  const points = new Map();
  rows.forEach(row => {
    // Blank or text cells mean "no data": Number("") would silently become 0
    const cell = (row[col] || "").trim();
    if (NUMBER_PATTERN.test(cell)) addPoint(points, OWID_CODES[row[1]] || row[1], +row[2], +cell);
  });
  return points;
}

async function loadOwid(entry) {
  const { slug, column, unit, format, source } = entry.owid;
  const text = await download(
    `https://ourworldindata.org/grapher/${slug}.csv?v=1&csvType=full&useColumnShortNames=true`, "Our World in Data");
  return {
    points: parseOwidCsv(text, column),
    label: entry.name,
    unit,
    format,
    credit: `${shorten(source, 110)}, via Our World in Data (CC BY)`
  };
}

const SOURCES = {
  owid: { name: "Our World in Data", load: loadOwid },
  wb: { name: "World Bank", load: loadWorldBank }
};

const CATALOGUE = [
  ...BUNDLE.owid.map(chart => ({
    code: `owid:${chart.slug}`,
    source: "owid",
    name: chart.name,
    topics: [chart.topic],
    popular: !!chart.popular,
    detail: `Our World in Data · ${chart.unit} · ${chart.years.join("–")} · ${chart.countries} countries`,
    owid: chart
  })),
  ...BUNDLE.wdi.list.map(([code, name, topicIds]) => {
    const topics = topicIds.map(i => BUNDLE.wdi.topics[i]);
    return { code, source: "wb", name, topics, popular: WB_POPULAR.has(code), detail: `World Bank · ${code} · ${topics.join(", ") || "Other"}` };
  })
];
// "CO₂" in names is also found by typing "co2"
CATALOGUE.forEach(d => { d.search = `${d.name} ${d.code} ${d.topics.join(" ")}`.replace(/₂/g, "2").toLowerCase(); });
const CATALOGUE_BY_CODE = new Map(CATALOGUE.map(d => [d.code, d]));
const TOPICS = Array.from(new Set(CATALOGUE.flatMap(d => d.topics))).sort();
