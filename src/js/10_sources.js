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

// { name: short credit, detail: full citation, url: the publisher's own page, also: a second publisher }
function sourceOf(m) {
  let detail = m.sourceText || BUNDLE.meta.sources[m.dataKey] || "";
  if (m.source) return { ...m.source, detail };
  const eurostat = detail.match(/^Eurostat, table (\w+)/);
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

// The World Bank has no figures for these two: the built-in ones are the UN's
const UN_PLACES = new Set(["TWN", "VAT"]);
const FILLED_BY_UN = new Set(["population", "fertility", "lifeexp"]);
const UN_SOURCE = { name: `UN, ${VIA_OWID}`, detail: `UN, World Population Prospects, ${VIA_OWID}`, url: `${OWID_PAGE}population` };
function sourcesFor(m, places) {
  if (!FILLED_BY_UN.has(m.key) || !places.some(id => UN_PLACES.has(id))) return [sourceOf(m)];
  return places.every(id => UN_PLACES.has(id)) ? [UN_SOURCE] : [sourceOf(m), UN_SOURCE];
}

// "Source: World Bank", each name linked to its page; the full citation shows on hover,
// or in place of the name when there is room for it
function showSources(element, metrics, inFull = false, places = []) {
  const byName = new Map(metrics.flatMap(m => sourcesFor(m, places)).flatMap(s => (s.also && !inFull ? [s, s.also] : [s])).map(s => [s.name, s]));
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

// Plain-text credit for images and CSV files
function creditText(metrics, places = []) {
  const credits = Array.from(new Set([...metrics.flatMap(m => sourcesFor(m, places)).map(s => s.detail), ...groupCredits(metrics, places).map(g => g.full)]));
  return `${credits.length > 1 ? "Sources" : "Source"}: ${credits.join("; ")}`;
}
