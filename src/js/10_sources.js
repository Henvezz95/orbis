// =========================================================================
// SOURCES — who publishes each indicator. The credit appears under every chart,
//     in the legend and in every export. Full list with licences: src/index.html (help).
// =========================================================================
const OWID_PAGE = "https://ourworldindata.org/grapher/";
const OECD_EXPLORER = "https://data-explorer.oecd.org/vis?lc=en&df%5Bds%5D=dsDisseminateFinalDMZ&df%5Bag%5D=OECD.CFE.EDS";
const VIA_OWID = "via Our World in Data";
const BUILT_IN_SOURCES = {
  u5mr: { name: `Gapminder and UN IGME, ${VIA_OWID}`, url: `${OWID_PAGE}child-mortality` },
  hdi: { name: `UNDP, ${VIA_OWID}`, url: `${OWID_PAGE}human-development-index` },
  medage: { name: `UN, ${VIA_OWID}`, url: `${OWID_PAGE}median-age` }
};

// { name: short credit, detail: full citation, url: the publisher's own page }
function sourceOf(m) {
  let detail = m.sourceText || BUNDLE.meta.sources[m.dataKey] || "";
  if (m.source) return { ...m.source, detail };
  const eurostat = detail.match(/^Eurostat, tables? (\w+)/);
  if (eurostat) {
    return { name: "Eurostat", detail, url: `https://ec.europa.eu/eurostat/databrowser/view/${eurostat[1]}/default/table` };
  }
  const oecd = detail.match(/^OECD .*, table ([\w@]+)/);
  if (oecd) return { name: "OECD", detail, url: `${OECD_EXPLORER}&df%5Bid%5D=${encodeURIComponent(oecd[1])}` };
  const builtIn = BUILT_IN_SOURCES[m.key];
  const isLive = m.wbCode && liveState.get(m.dataKey) === "live";
  if (builtIn && !isLive) return { ...builtIn, detail };
  if (builtIn) detail += `; updated from World Bank WDI ${m.wbCode}`;
  return { name: "World Bank", detail, url: `https://data.worldbank.org/indicator/${m.wbCode}` };
}

// ---- Places and years that the main source lacks come from another one ----
// Map(place -> { by: "imf" or "un", years: [[first, last], ...] }), from data/imf.json and data/un.json
const OTHER_SOURCES = {
  imf: { name: "IMF", detail: BUNDLE.meta.others.imf, url: "https://data.imf.org/en/datasets/IMF.RES:WEO" },
  un: { name: "UN", detail: BUNDLE.meta.others.un, url: "https://population.un.org/wpp/" }
};
const builtInFills = new Map();
Object.entries(BUNDLE.filled).forEach(([by, indicators]) => Object.entries(indicators).forEach(([dataKey, places]) => {
  builtInFills.set(dataKey, new Map(Object.entries(places).map(([id, years]) => [id, { by, years }])));
}));
const NO_FILLS = new Map();
const fillsOf = m => m.fills || builtInFills.get(m.dataKey) || NO_FILLS;
const isFilled = (fill, year) => fill.years.some(([first, last]) => year >= first && year <= last);

// Does the main source have nothing at all for this place?
function isAllFilled(m, id) {
  const [fill, entry] = [fillsOf(m).get(id), store.get(m.dataKey).get(id)];
  return !!fill && !!entry && entry.points.every(p => isFilled(fill, p.year));
}

// The publishers behind the figures of these places; without places, behind the whole map
function sourcesFor(m, places) {
  const fills = fillsOf(m);
  const isCalculated = id => GROUPS.has(id) && !!(groupOrigin(m, id) || {}).rule;
  const ids = places.length ? places.flatMap(id => (isCalculated(id) ? GROUPS.get(id).members : [id])) : Array.from(fills.keys());
  const others = Array.from(new Set(ids.filter(id => fills.has(id)).map(id => fills.get(id).by)), by => OTHER_SOURCES[by]);
  return places.length && ids.every(id => isAllFilled(m, id)) ? others : [sourceOf(m), ...others];
}

// "Source: World Bank", each name linked to its page; the full citation shows on hover,
// or in place of the name when there is room for it
function showSources(element, metrics, inFull = false, places = []) {
  const byName = new Map(metrics.flatMap(m => sourcesFor(m, places)).map(s => [s.name, s]));
  element.textContent = byName.size > 1 ? "Sources: " : "Source: ";
  const groups = groupCredits(metrics, places);
  element.title = Array.from(new Set([...metrics.flatMap(m => sourcesFor(m, places)).map(s => s.detail), ...groups.map(g => g.full)])).join("\n");
  Array.from(byName.values()).forEach((s, i) => {
    const link = makeEl("a", "", inFull ? s.detail : s.name);
    link.href = s.url;
    link.target = "_blank";
    link.rel = "noopener";
    element.append(i ? ", " : "", link);
  });
  groups.forEach(g => element.append(` · ${g.short}`));
}

// The same in few words, where the full citations do not fit
function sourceNames(metrics, places = []) {
  const names = Array.from(new Set(metrics.flatMap(m => sourcesFor(m, places)).map(s => s.name)));
  return `${names.length > 1 ? "Sources" : "Source"}: ${names.join(", ")}`;
}

// Plain-text credit for images and CSV files
function creditText(metrics, places = []) {
  const credits = Array.from(new Set([...metrics.flatMap(m => sourcesFor(m, places)).map(s => s.detail), ...groupCredits(metrics, places).map(g => g.full)]));
  return `${credits.length > 1 ? "Sources" : "Source"}: ${credits.join("; ")}`;
}
