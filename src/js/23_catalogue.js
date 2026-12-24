// =========================================================================
// INDICATOR CATALOGUE — every indicator that can be shown, by place list and theme
//    Built-in: METRICS (03) and REGION_METRICS (30); their values come with the app or
//    from a small file beside it (31_regions.js).
//    World Bank: every World Development Indicator (name and code only).
//    Our World in Data: charts checked by scripts/prepare_owid.py.
//    World Bank and Our World in Data values are downloaded when an indicator is chosen.
//    load() returns { points: Map(iso3 -> [{ year, value }]), label, unit, format, credit, source }.
//    Missing values are left out, never turned into zeros.
// =========================================================================
const THEMES = [
  { id: "economy", name: "Economy" },
  { id: "work", name: "Work & income" },
  { id: "population", name: "Population" },
  { id: "health", name: "Health" },
  { id: "education", name: "Education & science" },
  { id: "environment", name: "Energy & environment" },
  { id: "society", name: "Society" }
];

const OWID_THEMES = {
  "Income & work": "work", "Health": "health", "Education & research": "education",
  "Emissions & climate": "environment", "Energy & electricity": "environment",
  "Environment": "environment", "Food & agriculture": "environment",
  "Democracy & rights": "society", "War & violence": "society", "Wellbeing & society": "society"
};

const owidGroup = chart => `${chart.topic}, from Our World in Data`;

// Theme and group of World Bank indicators, from the start of their code; the first match counts
const WB_FAMILIES = [
  [/^SP\.DYN\.(IMRT|LE00|AMRT|TO65)|^SH\.(DYN|DTH|MMR)|^SH\.STA\.(MMRT|SUIC|TRAF|POIS|AIRP|WASH)/, "health", "Mortality and life expectancy"],
  [/^SH\.(HIV|TBS|MLR|IMM|VAC)|^SH\.STA\.(DIAB|ARIC|ORCF|ORTH)/, "health", "Diseases and vaccines"],
  [/^SH[._](XPD|MED|UHC|SGR)/, "health", "Health care and its costs"],
  [/^SH\.H2O|^SH\.STA\.(BASS|SMSS|ODFC|HYGN)/, "health", "Water and sanitation"],
  [/^SN|^SH\.(ANM|PRG|SVR)|^SH\.STA\.(STNT|WAST|MALN|OWGH|BFED)/, "health", "Nutrition"],
  [/^SH|^SP\.UWT/, "health", "Births, habits and prevention"],
  [/^SP\.POP\.(SCIE|TECH)|^GB|^IP/, "education", "Research and patents"],
  [/^IT/, "education", "Internet and phones"],
  [/^SE\.PR[EM]/, "education", "Preschool and primary school"],
  [/^SE\.SEC/, "education", "Secondary school"],
  [/^SE\.TER/, "education", "University"],
  [/^SE\.XPD/, "education", "Education spending"],
  [/^(SE|HD_)/, "education", "Literacy and learning"],
  [/^SP\.(DYN|ADO|MTR|REG)|^SP\.POP\.BRTH/, "population", "Births and deaths"],
  [/^SM/, "population", "Migration and refugees"],
  [/^SP\.(URB|RUR)|^EN\.(POP|URB)/, "population", "Cities and density"],
  [/^SP\.POP\.(TOTL|GROW|DPND)/, "population", "Size and growth"],
  [/^SP\.POP/, "population", "Age groups"],
  [/^SP/, "society", "Families"],
  [/^EN\.GHG/, "environment", "Greenhouse gases"],
  [/^EN\.ATM/, "environment", "Air pollution"],
  [/^EG/, "environment", "Energy"],
  [/^AG/, "environment", "Land and farming"],
  [/^(EN|ER)/, "environment", "Water, nature and disasters"],
  [/^SL\.UEM/, "work", "Unemployment"],
  [/^SL\.TLF/, "work", "Labour force"],
  [/^SL/, "work", "Employment"],
  [/^SI/, "work", "Poverty and inequality"],
  [/^per_/, "work", "Social protection"],
  [/^MS|^VC/, "society", "Violence and the military"],
  [/^(SG|GD_)/, "society", "Women’s rights"],
  [/^(GOV_|IQ)/, "society", "Quality of government"],
  [/^NY/, "economy", "GDP, income and savings"],
  [/^NE/, "economy", "Spending, investment and trade balance"],
  [/^NV/, "economy", "Agriculture, industry and services"],
  [/^FP|^FR|^P[AX]/, "economy", "Prices, interest and exchange rates"],
  [/^(BX|BM|BN|BG)/, "economy", "Balance of payments"],
  [/^T[GMTX]/, "economy", "Goods traded"],
  [/^ST/, "economy", "Tourism"],
  [/^G[CF]/, "economy", "Government budget"],
  [/^DT\.ODA|^DC/, "economy", "Foreign aid"],
  [/^DT/, "economy", "Foreign debt"],
  [/^(CM|F)/, "economy", "Banks and markets"],
  [/^(IS|LP|IE)/, "economy", "Transport and infrastructure"],
  [/^IC/, "economy", "Business conditions"],
  [/./, "economy", "Other"]
];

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
  const { label, unit } = splitNameUnit(meta.name || entry.fullName);
  const org = (meta.sourceOrganization || "")
    .replace(/\s*,?\s*uri:\s*\S+/gi, "").replace(/\s+/g, " ").replace(/[,;\s]+$/, "").trim();
  return {
    points,
    label,
    unit,
    format: /%/.test(unit) ? "percent" : /US\$/.test(unit) ? "dollar" : "number",
    credit: `World Bank WDI ${entry.code}${org ? ` — ${shortenWords(org, 150)}` : ""}`,
    source: { name: "World Bank", url: `https://data.worldbank.org/indicator/${entry.code}` }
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
    credit: `${shortenWords(source, 150)}, via Our World in Data (CC BY)`,
    source: { name: `${shorten(source.split(/ \(|;/)[0], 40)}, ${VIA_OWID}`, url: `${OWID_PAGE}${slug}` }
  };
}

// load() returns downloaded values, open() a finished metric
const PROVIDERS = {
  regionFile: { name: "orbis.exe", open: entry => openRegionIndicator(entry) },
  owid: { name: "Our World in Data", load: loadOwid },
  wb: { name: "World Bank", load: loadWorldBank }
};

// One entry per indicator:
//   key       also used in links; world indicators from the catalogue use their code
//   level     which places have it: "countries" or one of REGION_LISTS (06)
//   theme, group, popular, builtIn: where it is listed
//   provider  downloads the values of a catalogue indicator
//   hidden    same figures as a built-in indicator (still opened by old links)
const INDICATORS = [];
const INDICATOR_BY_KEY = new Map();
function addIndicator(entry, words = "") {
  entry.search = plain(`${entry.name} ${entry.note} ${words}`);
  INDICATORS.push(entry);
  INDICATOR_BY_KEY.set(entry.key, entry);
}

// Subjects in the order of the tables above, the ones from Our World in Data first
const GROUP_ORDER = [...new Set([...BUNDLE.owid.map(owidGroup), ...WB_FAMILIES.map(([, , group]) => group)])];

const builtInCodes = new Map(METRICS.flatMap(m => seriesOf(m)
  .filter(v => v.wbCode).map(v => [v.wbCode, m.key])));
const wbWords = new Map(); // built-in key -> World Bank names of the same figures
BUNDLE.wdi.list.forEach(([code, name]) => {
  const key = builtInCodes.get(code);
  if (key) wbWords.set(key, `${wbWords.get(key) || ""} ${name} ${code}`);
});

METRICS.forEach(m => addIndicator({
  key: m.key, level: "countries", builtIn: true, popular: true, theme: m.theme,
  name: m.label, tab: m.tab,
  note: `${m.variants ? "US$: nominal, real or PPP" : m.unitShort} · ${sourceOf(m).name}`
}, `${m.tab} ${wbWords.get(m.key) || ""}`));

BUNDLE.owid.forEach(chart => addIndicator({
  key: `owid:${chart.slug}`, code: `owid:${chart.slug}`, level: "countries", provider: "owid", owid: chart,
  theme: OWID_THEMES[chart.topic], group: owidGroup(chart), popular: !!chart.popular,
  name: chart.name,
  note: `${chart.unit} · ${chart.countries} countries, ${chart.years.join("–")} · Our World in Data`
}, chart.topic));

BUNDLE.wdi.list.forEach(([code, name, topics]) => {
  const [, theme, group] = WB_FAMILIES.find(([pattern]) => pattern.test(code));
  const { label, unit } = splitNameUnit(name);
  addIndicator({
    key: code, code, level: "countries", provider: "wb",
    theme, group, popular: WB_POPULAR.has(code), hidden: builtInCodes.has(code),
    name: label, fullName: name,
    note: `${unit ? `${unit} · ` : ""}World Bank`
  }, `${name} ${code} ${group} ${topics.map(i => BUNDLE.wdi.topics[i]).join(" ")}`);
});
