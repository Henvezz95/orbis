// =========================================================================
// INDICATOR CATALOGUE — every indicator that can be shown, by place list and theme
//    Built-in: METRICS (03) and REGION_METRICS (30); their values come with the app or
//    from a small file beside it (31_regions.js).
//    World Bank: every World Development Indicator (name and code only).
//    Our World in Data: charts checked by scripts/prepare_owid.py.
//    IMF: public finances, prepared by scripts/prepare_imf.py; one small file each beside the app.
//    All values are downloaded when an indicator is chosen.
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
  { id: "food", name: "Food & farming" },
  { id: "society", name: "Society" }
];

const OWID_THEMES = Object.fromEntries(Object.entries({
  economy: ["Trade, taxes & savings", "Tourism & travel", "Mining & raw materials", "Foreign aid"],
  work: ["Income & work"],
  population: ["Births, deaths & ageing"],
  health: ["Health", "Causes of death", "Cancer", "Infections & vaccines", "Alcohol, tobacco & drugs"],
  education: ["Education & research", "Technology & space"],
  environment: ["Emissions & climate", "CO₂ by source", "Energy & electricity", "Environment", "Forests", "Disasters"],
  food: ["Food & diet", "Crops: harvest", "Crops: yield", "Animals & fish", "Farmland & fertilizer"],
  society: ["Wellbeing & society", "Values & beliefs", "Democracy & rights", "How power works", "Women & men", "Crime & justice", "War & violence"]
}).flatMap(([theme, topics]) => topics.map(topic => [topic, theme])));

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
  [/^AG\.(PRD|YLD|CON)|^AG\.LND\.(AGRI|ARBL|CREL|CROP|IRIG|TRAC)/, "food", "Farming"],
  [/^ER\.FSH/, "food", "Fishing"],
  [/^AG/, "environment", "Land and forests"],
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

// ---- Public finances, from the IMF ----
const IMF_GROUP = "Government budget";
const IMF_INDICATORS = [
  { id: "debt", name: "Public debt", short: "DEBT", unit: "% of GDP", popular: true, words: "national sovereign government gross debt",
    about: "What the government owes, before subtracting what it owns. In most countries it includes regions, cities and social security." },
  { id: "balance", name: "Budget deficit or surplus", short: "DEFICIT", unit: "% of GDP, below 0 = deficit", popular: true, words: "public deficit budget balance net lending borrowing",
    about: "What the government takes in minus what it spends in a year, interest included." },
  { id: "spending", name: "Government spending", short: "SPENDING", unit: "% of GDP", words: "public expenditure expense",
    about: "Everything the government spends in a year, including investment and interest. In most countries it includes regions, cities and social security." },
  { id: "revenue", name: "Government revenue", short: "REVENUE", unit: "% of GDP", words: "public income taxes",
    about: "Taxes, social contributions, grants and other income of the government. In most countries it includes regions, cities and social security." },
  { id: "interest", name: "Interest on public debt", short: "INTEREST", unit: "% of GDP", words: "government interest payments cost of debt",
    about: "What the government pays in interest on its debt in a year." }
];
const IMF_PAGES = {
  weo: OTHER_SOURCES.imf,
  history: { name: "IMF", url: "https://www.imf.org/external/datamapper/datasets/FPP" }
};

// World Bank indicators that now have a better version in the list; old links still open them:
// central government only, few countries (none for Italy, France, Japan or China after 1992)
const REPLACED_BY_IMF = new Set(["GC.DOD.TOTL.GD.ZS", "GC.NLD.TOTL.GD.ZS", "GC.XPN.TOTL.GD.ZS", "GC.REV.XGRT.GD.ZS"]);
// Not real yearly values (the same average every year): old links open the new version
const REPLACED_KEYS = { "AG.LND.PRCP.MM": "owid:average-precipitation-per-year" };
const currentKey = key => REPLACED_KEYS[key] || key;

// World Bank indicators whose missing countries and years come from the IMF: code -> file in imf/.
// The UN has files in un/ for the indicators in BUNDLE.unGaps, mostly for Taiwan alone
const FILLED_BY_IMF = {
  "FP.CPI.TOTL.ZG": "inflation", "NY.GDP.MKTP.KD.ZG": "growth", "NY.GDP.PCAP.KD.ZG": "growth_per_person",
  "SL.UEM.TOTL.ZS": "unemployment", "BN.CAB.XOKA.GD.ZS": "current_account"
};

// Red above zero and blue below, up to this value on both sides (chosen by hand: extreme
// values, such as hyperinflation, would leave the other countries almost white)
const WARM_COLOR_LIMITS = {
  "FP.CPI.TOTL.ZG": 15,
  "NY.GDP.MKTP.KD.ZG": 10,
  "imf:balance": 12,
  "owid:annual-temperature-anomalies": 2
};

const WB_POPULAR = new Set([
  "SP.POP.TOTL", "SP.POP.GROW", "SP.URB.TOTL.IN.ZS", "SP.POP.65UP.TO.ZS", "SM.POP.NETM",
  "SP.DYN.CBRT.IN", "SP.DYN.IMRT.IN", "SH.STA.MMRT", "SP.ADO.TFRT", "SP.DYN.LE00.FE.IN",
  "SL.TLF.CACT.FE.ZS", "SL.UEM.TOTL.ZS", "FP.CPI.TOTL.ZG", "NY.GDP.MKTP.KD.ZG", "SI.POV.GINI",
  "SI.POV.DDAY", "IT.NET.USER.ZS", "EG.ELC.ACCS.ZS", "EN.GHG.CO2.PC.CE.AR5", "SH.XPD.CHEX.PC.CD",
  "SG.GEN.PARL.ZS", "SE.TER.ENRR"
]);
const OWID_CODES = { OWID_KOS: "XKX", OWID_WRL: WORLD };
const NUMBER_PATTERN = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;

function addPoint(points, iso3, year, value, minYear = FIRST_DATA_YEAR) {
  if (!countryNames.has(iso3) || !(year >= minYear && year <= LAST_DATA_YEAR) || !Number.isFinite(value)) return;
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

// The World Bank gives no unit for these: they all count people
function splitWorldBankName(code, name) {
  const { label, unit } = splitNameUnit(name);
  if (unit) return { label, unit };
  if (code === "SM.POP.NETM") return { label, unit: "people per year" };
  return { label, unit: /^S[MP]\.(POP|URB|RUR)|^EN\.URB/.test(code) ? "people" : "" };
}

async function loadWorldBank(entry) {
  const base = "https://api.worldbank.org/v2";
  const id = encodeURIComponent(entry.code);
  const [dataText, metaText] = await Promise.all([
    download(`${base}/country/all/indicator/${id}?format=json&per_page=20000&date=${FIRST_DATA_YEAR}:${LAST_DATA_YEAR}`, "the World Bank",
      { key: entry.key, meter: worldBankMeter() }),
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
    const place = row.countryiso3code || WB_INCOME_GROUPS[row.country && row.country.id];
    if (typeof row.value === "number" && !isProjection(entry.code, place, +row.date)) addPoint(points, place, +row.date, row.value);
  });
  const { label, unit } = splitWorldBankName(entry.code, meta.name || entry.fullName);
  const limit = BUNDLE.lastRecorded[entry.code];
  const org = (meta.sourceOrganization || "")
    .replace(/\s*,?\s*uri:\s*\S+/gi, "").replace(/\s+/g, " ").replace(/[,;\s]+$/, "").trim();
  return {
    points,
    fills: await fillGaps(points, entry.code),
    label,
    unit,
    format: /%/.test(unit) ? "percent" : /US\$/.test(unit) ? "dollar" : "number",
    credit: `World Bank WDI ${entry.code}${org ? ` — ${shortenWords(org, 150)}` : ""}${limit ? `; without UN projections (after ${limit[0]})` : ""}`,
    about: definitionFrom(meta.sourceNote),
    aboutSource: ["World Bank", `https://data.worldbank.org/indicator/${entry.code}`],
    source: { name: "World Bank", url: `https://data.worldbank.org/indicator/${entry.code}` }
  };
}

// Adds the countries and years that the World Bank does not have, and returns which (see fillsOf);
// without the file, the World Bank's own values stay
async function fillGaps(points, code) {
  const fills = new Map();
  const by = code in FILLED_BY_IMF ? "imf" : BUNDLE.unGaps.includes(code) ? "un" : null;
  if (!by) return fills;
  const file = await fetchBesidePage(`${by}/${by === "imf" ? FILLED_BY_IMF[code] : code}.json`).catch(() => ({ series: {} }));
  Object.entries(file.series).forEach(([iso3, [first, ...values]]) => {
    const known = new Set((points.get(iso3) || []).map(p => p.year));
    const added = d3.range(first, first + values.length).filter(year => values[year - first] !== null && !known.has(year));
    added.forEach(year => addPoint(points, iso3, year, values[year - first]));
    if (added.length) fills.set(iso3, { by, years: rangesOf(added) });
  });
  return fills;
}

async function loadImf(entry) {
  const { id, unit, name, short, about } = entry.imf;
  const file = await fetchBesidePage(`imf/${id}.json`, entry.key);
  const points = new Map();
  Object.entries(file.series).forEach(([iso3, [first, ...values]]) => {
    values.forEach((value, i) => {
      if (value !== null) addPoint(points, iso3, first + i, value, EARLIEST_HISTORY_YEAR);
    });
  });
  return {
    points, about, label: name, short, unit, format: "percent", credit: file.source, built: file.built,
    source: id === "interest" ? IMF_PAGES.history : IMF_PAGES.weo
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
  const bestName = new Map(); // group -> how good the name is that its values come from
  rows.forEach(row => {
    // Blank or text cells mean "no data": Number("") would silently become 0
    const cell = (row[col] || "").trim();
    if (!NUMBER_PATTERN.test(cell)) return;
    const [group, rank] = GROUP_OF_ENTITY.get(row[0]) || [];
    if (group) {
      if (rank > (bestName.get(group) ?? Infinity)) return;
      if (rank !== bestName.get(group)) points.delete(group);
      bestName.set(group, rank);
    }
    addPoint(points, group || OWID_CODES[row[1]] || row[1], +row[2], +cell, EARLIEST_HISTORY_YEAR);
  });
  return points;
}

// [2012, 2013, 2014, 2016] -> [[2012, 2014], [2016, 2016]]
function rangesOf(years) {
  const ranges = [];
  years.slice().sort((a, b) => a - b).forEach(year => {
    const last = ranges[ranges.length - 1];
    if (last && year === last[1] + 1) last[1] = year;
    else ranges.push([year, year]);
  });
  return ranges;
}

// [[2012, 2014], [2016, 2016]] -> "2012–2014 and 2016"
const rangesText = ranges => ranges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(", ").replace(/, ([^,]*)$/, " and $1");
const yearRanges = years => rangesText(rangesOf(years));

// Takes out errors of the source, as data/owid_charts.json says; scripts/prepare_owid.py does the
// same. Returns what is missing now: Map(place -> why)
function removeErrors(points, { limits: [low, high] = [-Infinity, Infinity], leave_out: known = {}, until = Infinity }) {
  const removed = new Map();
  points.forEach((list, place) => {
    const { years = [], why } = known[place] || {};
    const isImpossible = p => p.value < low || p.value > high;
    const impossible = list.filter(isImpossible);
    const listed = list.filter(p => years.includes(p.year));
    if (impossible.length) {
      const [from, to] = d3.extent(impossible, p => p.value).map(plainNumber);
      removed.set(place, `Left out: ${yearRanges(impossible.map(p => p.year))}. The source has ${from === to ? from : `values from ${from} to ${to}`}, which is not plausible.`);
    } else if (listed.length) {
      removed.set(place, `Left out: ${yearRanges(listed.map(p => p.year))}. ${why[0].toUpperCase()}${why.slice(1)}.`);
    }
    const kept = list.filter(p => !isImpossible(p) && !years.includes(p.year) && p.year <= until);
    if (kept.length) points.set(place, kept);
    else points.delete(place);
  });
  return removed;
}

// Years without a row: a running total stays the same, and no events are zero events
function fillMissingYears(points, missing) {
  const [first, last] = d3.extent(Array.from(points.values()).flat(), p => p.year);
  points.forEach(list => {
    const values = new Map(list.map(p => [p.year, p.value]));
    let total = 0;
    for (let year = missing === "same" ? d3.min(values.keys()) : first; year <= last; year++) {
      if (values.has(year)) total = values.get(year);
      else list.push({ year, value: missing === "same" ? total : 0 });
    }
  });
}

// What an indicator measures, in the words of its publisher: without links and markup, and not too long
const LONGEST_DEFINITION = 600;
function definitionFrom(...texts) {
  const clean = texts.filter(Boolean).map(text => text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|\b_|_\b)/g, "").replace(/^\s*[-*] /gm, "").replace(/\s+/g, " ").trim());
  // The second text only if the first one says little
  const text = clean.length > 1 && clean[0].length < 60 ? clean.slice(0, 2).join(" ") : clean[0] || "";
  if (text.length <= LONGEST_DEFINITION) return text;
  const start = text.slice(0, LONGEST_DEFINITION);
  return `${start.slice(0, Math.max(start.lastIndexOf(". ") + 1, 300)).trim()} …`;
}

async function loadOwid(entry) {
  const { slug, view, column, unit, format, source, publisher, size, missing, footnote = true, people_projected_from: projectedFrom } = entry.owid;
  const address = kind => `${OWID_PAGE}${slug}.${kind}?v=1&csvType=full&useColumnShortNames=true${view ? `&${view}` : ""}`;
  const [text, details] = await Promise.all([
    download(address("csv"), "Our World in Data", { key: entry.key, meter: sizeMeter(size) }),
    download(address("metadata.json"), "Our World in Data").then(JSON.parse).catch(() => ({ chart: {}, columns: {} })) // then without a definition
  ]);
  const points = parseOwidCsv(text, column);
  const removed = removeErrors(points, entry.owid);
  if (missing) fillMissingYears(points, missing);
  const page = `${OWID_PAGE}${slug}${view ? `?${view}` : ""}`;
  const notes = (entry.owid.notes || []).map(key => aboutNote(key, page));
  if (missing) notes.push({ text: missing === "same" ? "A running total: it stays the same in years when the source has nothing to add." : "Years without an entry in the source count as zero.", sources: [] });
  if (projectedFrom) notes.push({ text: `From ${projectedFrom} on, the number of people it is divided by is the UN’s projection.`, sources: [] });
  return {
    points,
    removed,
    notes,
    about: [
      definitionFrom(details.chart.subtitle, (details.columns[column] || {}).descriptionShort),
      footnote ? definitionFrom(details.chart.note) : ""
    ].filter(Boolean),
    aboutSource: ["Our World in Data", page],
    label: entry.name,
    unit,
    format,
    credit: `${shortenWords(source, 150)}, via Our World in Data (CC BY)`,
    source: { name: `${publisher || shorten(source.split(/ \(|;/)[0], 40)}, ${VIA_OWID}`, url: page }
  };
}

// load() returns downloaded values, open() a finished metric
const PROVIDERS = {
  regionFile: { name: "Orbis Terrarum", open: entry => openRegionIndicator(entry) },
  owid: { name: "Our World in Data", load: loadOwid },
  imf: { name: "the IMF", load: loadImf },
  wb: { name: "World Bank", load: loadWorldBank }
};

// One entry per indicator:
//   key       also used in links; world indicators from the catalogue use their code
//   level     which places have it: "countries" or one of REGION_LISTS (06)
//   theme, group, popular, builtIn: where it is listed
//   provider  downloads the values of a catalogue indicator
//   hidden    same figures as a built-in indicator, or a better version is listed (still opened by old links)
const INDICATORS = [];
const INDICATOR_BY_KEY = new Map();
function addIndicator(entry, words = "") {
  entry.search = plain(`${entry.name} ${entry.note} ${words}`);
  INDICATORS.push(entry);
  INDICATOR_BY_KEY.set(entry.key, entry);
}

// Subjects in the order of the tables above, populated once catalogue.json arrives
let GROUP_ORDER = [...WB_FAMILIES.map(([, , group]) => group)];

METRICS.forEach(m => addIndicator({
  key: m.key, level: "countries", builtIn: true, popular: true, theme: m.theme,
  name: m.label, tab: m.tab,
  note: `${m.variants ? "US$: nominal, real or PPP" : m.unitShort} · ${sourceOf(m).name}`
}, `${m.tab}`));

// Catalogue metadata (WDI, OWID, IMF coverage, UN gaps, regional place names) is fetched on demand
let catalogueLoaded = false;
let cataloguePromise = null;
function registerCatalogue(cat) {
  if (catalogueLoaded) return;
  BUNDLE.wdi = cat.wdi;
  BUNDLE.owid = cat.owid;
  BUNDLE.imf = cat.imf;
  BUNDLE.unGaps = cat.unGaps;
  Object.entries(cat.regionPlaces || {}).forEach(([id, places]) => {
    if (BUNDLE.regionLists[id]) BUNDLE.regionLists[id].places = places;
  });
  GROUP_ORDER = [...new Set([...cat.owid.map(owidGroup), ...WB_FAMILIES.map(([, , group]) => group)])];

  const builtInCodes = new Map(METRICS.flatMap(m => seriesOf(m).filter(v => v.wbCode).map(v => [v.wbCode, m.key])));
  cat.wdi.list.forEach(([code, name]) => {
    const key = builtInCodes.get(code);
    if (!key) return;
    const entry = INDICATOR_BY_KEY.get(key);
    if (entry) entry.search += ` ${plain(`${name} ${code}`)}`;
  });

  cat.owid.forEach(chart => addIndicator({
    key: `owid:${chart.id || chart.slug}`, code: `owid:${chart.id || chart.slug}`, level: "countries", provider: "owid", owid: chart,
    theme: OWID_THEMES[chart.topic], group: owidGroup(chart), popular: !!chart.popular,
    name: chart.name,
    note: `${chart.unit} · ${chart.countries} countries, ${chart.years.join("–")} · Our World in Data`
  }, `${chart.topic} ${chart.words || ""}`));

  IMF_INDICATORS.forEach(d => {
    const [countries, first, last] = cat.imf[d.id];
    addIndicator({
      key: `imf:${d.id}`, code: `imf:${d.id}`, level: "countries", provider: "imf", imf: d,
      theme: "economy", group: IMF_GROUP, popular: !!d.popular,
      name: d.name,
      note: `${d.unit} · ${countries} countries, ${first}–${last} · IMF`
    }, `${d.words} ${IMF_GROUP} International Monetary Fund`);
  });

  cat.wdi.list.filter(([code]) => !REPLACED_KEYS[code]).forEach(([code, name, topics]) => {
    const [, theme, group] = WB_FAMILIES.find(([pattern]) => pattern.test(code));
    const { label, unit } = splitWorldBankName(code, name);
    addIndicator({
      key: code, code, level: "countries", provider: "wb",
      theme, group, popular: WB_POPULAR.has(code), hidden: builtInCodes.has(code) || REPLACED_BY_IMF.has(code),
      name: label, fullName: name,
      note: `${unit ? `${unit} · ` : ""}World Bank${FILLED_BY_IMF[code] ? " and IMF" : ""}`
    }, `${name} ${code} ${group} ${topics.map(i => cat.wdi.topics[i]).join(" ")}`);
  });
  catalogueLoaded = true;
}

async function ensureCatalogue() {
  if (catalogueLoaded) return true;
  if (!cataloguePromise) {
    cataloguePromise = fetchBesidePage("catalogue.json", "catalogue")
      .then(cat => {
        registerCatalogue(cat);
        return true;
      })
      .catch(err => {
        cataloguePromise = null;
        throw err;
      });
  }
  return cataloguePromise;
}
