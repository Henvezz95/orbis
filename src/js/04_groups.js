// =========================================================================
// GROUPS OF COUNTRIES — the EU, ASEAN, the continents... can join a chart like a country
//     They are in no map, ranking or count: only get() and has() of an indicator's values find
//     them (SeriesMap, 04_data_store.js). A published figure comes first: the World Bank's or
//     Our World in Data's arrive with the indicator. Without one, the members are combined as
//     data/group_rules.json says, only for the years when all of them have data.
//     groups.json has the built-in indicators and the rules; it is downloaded on first use.
//     Lists of countries and tests of the rules: scripts/prepare_groups.py and prepare_group_rules.py.
// =========================================================================
const GROUP_OF_ENTITY = new Map(); // name in Our World in Data -> [group, how many better names it has]
GROUPS.forEach((group, id) => (group.owid || []).forEach((name, i) => GROUP_OF_ENTITY.set(name, [id, i])));
// The World Bank's data has no three-letter code for these
const WB_INCOME_GROUPS = { XD: "HIC", XT: "UMC", XN: "LMC", XM: "LIC" };

// Weights that are already in the app: World Bank code -> dataKey
const BUILT_IN_WEIGHTS = {
  "SP.POP.TOTL": "population", "NY.GDP.MKTP.CD": "gdp", "NY.GDP.MKTP.KD": "gdp_real", "NY.GDP.MKTP.PP.KD": "gdp_ppp"
};

let groupData = null; // groups.json, once here
let groupDownload = null;
function loadGroupData() {
  groupDownload = groupDownload || fetchBesidePage("groups.json").then(file => {
    groupData = { ...file, ruleOf: new Map(Object.entries(file.rules).flatMap(([rule, codes]) => codes.map(code => [code, rule]))) };
    DATA_SERIES.forEach(({ dataKey, scale }) => {
      const map = store.get(dataKey);
      if (!map) return;
      const { groups } = map;
      GROUPS.forEach((_, id) => {
        const packed = file.metrics[dataKey][id];
        groups.set(id, packed ? buildEntry(id, unpackSeries(packed, scale), "snapshot") : null);
      });
    });
    drawGroupsAgain();
    return groupData;
  }).catch(err => {
    groupDownload = null; // next time, try again
    throw err;
  });
  return groupDownload;
}

// ---- The values of a group: an entry like a country's, or undefined ----
const groupReasons = new Map(); // "dataKey|group" -> why there is none
const LOADING_MEMBERS = "loading the data of its members";
const groupsWanted = new Set();
function groupEntry(series, id) {
  const known = series.groups.get(id);
  if (known !== undefined) return known || undefined;
  const job = `${series.dataKey}|${id}`;
  if (levelOfKey(series.dataKey) === "countries" && !groupsWanted.has(job)) {
    groupsWanted.add(job);
    groupReasons.set(job, LOADING_MEMBERS);
    findGroup(series, id, job);
  }
  return undefined;
}

async function findGroup(series, id, job) {
  try {
    await loadGroupData();
    if (series.groups.has(id)) { // a built-in indicator
      groupReasons.delete(job);
      return;
    }
    const points = await combineMembers(series, id);
    series.groups.set(id, points.length ? buildEntry(id, points, "live") : null);
    if (!points.length) groupReasons.set(job, `there is no year with data for all its ${GROUPS.get(id).members.length} members`);
  } catch (err) {
    series.groups.set(id, null);
    groupReasons.set(job, err.message);
    if (!(err instanceof NotCombined)) setTimeout(() => { // the download failed: allow another try
      series.groups.delete(id);
      groupsWanted.delete(job);
    }, 20000);
  }
  drawGroupsAgain();
}

// Several can arrive together: the charts that show a group are drawn once
let groupsRedrawQueued = false;
function drawGroupsAgain() {
  if (groupsRedrawQueued) return;
  groupsRedrawQueued = true;
  requestAnimationFrame(() => {
    groupsRedrawQueued = false;
    openWindows.forEach(state => {
      if (state.countries.some(id => GROUPS.has(id))) whenNear(state, () => renderPopup(state, false));
      if (state.el.classList.contains("adding")) state.renderAddBar();
    });
    if (searchResults.classList.contains("open")) renderSearch(searchResults, searchInput.value, closeSearch);
  });
}

// ---- Combining the members ----
class NotCombined extends Error {}

function combineRule(key) {
  const entry = INDICATOR_BY_KEY.get(key);
  if (entry.provider === "imf") return "gdp";
  if (entry.provider === "owid") return entry.owid.combine;
  return groupData.ruleOf.get(key) || (groupData.growth[key] ? "growth" : null);
}

async function combineMembers(series, id) {
  const key = series.dataKey.replace("catalogue:", "");
  const rule = combineRule(key);
  if (!rule) throw new NotCombined("this indicator cannot be added up or averaged over countries");
  const { members } = GROUPS.get(id);
  if (rule === "growth") {
    const code = groupData.growth[key];
    const level = await weightedSeries(await membersData([code], id), code, groupData.ruleOf.get(code), id);
    const before = new Map(level.map(p => [p.year, p.value]));
    return level.filter(p => before.get(p.year - 1) > 0).map(p => ({ year: p.year, value: (p.value / before.get(p.year - 1) - 1) * 100 }));
  }
  const values = new Map(members.map(iso3 => [iso3, series.get(iso3) ? series.get(iso3).byYear : new Map()]));
  return weightedSeries(new Map([[key, values]]), key, rule, id);
}

// [{ year, value }] for the years when all members have a value (and a weight)
async function weightedSeries(data, key, rule, id) {
  const { members } = GROUPS.get(id);
  const values = members.map(iso3 => data.get(key).get(iso3) || new Map());
  const years = Array.from(values[0].keys()).filter(year => values.every(v => v.has(year)));
  const isWeighted = rule in groupData.weights;
  const weights = isWeighted && years.length ? await memberWeights(rule, id) : null;
  return years.map(year => {
    const all = values.map(v => v.get(year));
    if (rule === "median") return { year, value: d3.median(all) };
    if (rule === "average") return { year, value: d3.mean(all) };
    if (!isWeighted) return { year, value: d3.sum(all) };
    const shares = members.map(iso3 => weights(iso3, year));
    return shares.every(w => w > 0) ? { year, value: d3.sum(all, (v, i) => v * shares[i]) / d3.sum(shares) } : null;
  }).filter(Boolean);
}

// A function (country, year) -> weight. As elsewhere in the app, a value up to CARRY_YEARS old will do.
async function memberWeights(name, id) {
  const [, products] = groupData.weights[name];
  const factors = [...new Set(products.flat().map(factor => factor.replace(/^-/, "")))];
  const toDownload = factors.filter(code => !BUILT_IN_WEIGHTS[code] && !code.startsWith("owid:"));
  const data = toDownload.length ? await membersData(toDownload, id) : new Map();
  await Promise.all(factors.filter(code => code.startsWith("owid:")).map(loadIndicator));
  const valueOf = (code, iso3, year) => {
    const inApp = BUILT_IN_WEIGHTS[code] || (code.startsWith("owid:") && `catalogue:${code}`);
    const byYear = inApp ? (store.get(inApp).get(iso3) || {}).byYear : data.get(code).get(iso3);
    for (let y = year; byYear && y >= year - CARRY_YEARS; y--) {
      if (byYear.has(y)) return byYear.get(y);
    }
    return NaN;
  };
  return (iso3, year) => d3.sum(products, factorsOf => factorsOf.reduce((product, factor) => (
    product * (factor.startsWith("-") ? 100 - valueOf(factor.slice(1), iso3, year) : valueOf(factor, iso3, year))), 1));
}

// World Bank indicators of the members of a group: Map(code -> Map(country -> Map(year -> value)))
const memberDownloads = new Map();
function membersData(codes, id) {
  const key = `${codes.join(";")}|${id}`;
  if (!memberDownloads.has(key)) {
    const url = `https://api.worldbank.org/v2/country/${GROUPS.get(id).members.join(";")}/indicator/${codes.join(";")}` +
      `?source=2&format=json&per_page=32000&date=${FIRST_DATA_YEAR}:${LAST_DATA_YEAR}`;
    memberDownloads.set(key, download(url, "the World Bank").then(text => {
      const out = new Map(codes.map(code => [code, new Map()]));
      const [, rows] = JSON.parse(text);
      rows.forEach(row => {
        const [code, iso3, year] = [row.indicator.id, row.countryiso3code, +row.date];
        if (typeof row.value !== "number" || !out.has(code) || isProjection(code, iso3, year)) return;
        if (!out.get(code).has(iso3)) out.get(code).set(iso3, new Map());
        out.get(code).get(iso3).set(year, row.value);
      });
      return out;
    }).catch(err => {
      memberDownloads.delete(key);
      throw err instanceof TypeError || err instanceof SyntaxError ? new Error("the World Bank sent an unreadable answer") : err;
    }));
  }
  return memberDownloads.get(key);
}

// ---- Words ----
const memberCount = id => countText(GROUPS.get(id).members.length, "country", "countries");

// Why a chart has no line for a group
const noGroupData = (m, id) => groupReasons.get(`${m.dataKey}|${id}`) || `no published figure, and not every one of its ${GROUPS.get(id).members.length} members has data`;

const isLoadingMembers = (m, id) => groupReasons.get(`${m.dataKey}|${id}`) === LOADING_MEMBERS;

// Where the values of a group come from, if not from the indicator's own source: a published
// source { by, full } or a rule { rule }; null when there is nothing to add
function groupOrigin(m, id) {
  if (!groupData || !store.get(m.dataKey).has(id)) return null;
  const origin = groupData.origin[m.dataKey];
  if (!origin) return store.get(m.dataKey).published.has(id) ? null : { rule: combineRule(m.key) };
  const isWorldBank = sourceOf(m).name === "World Bank";
  if (origin[id] === "wb") return isWorldBank ? null : { by: "World Bank", full: `World Bank WDI ${groupData.codes[m.dataKey]}` };
  if (origin[id] === "owid") return isWorldBank ? { by: "Our World in Data", full: "Our World in Data" } : null;
  return { rule: origin[id] };
}

// What to add to the credits for the groups in a chart: [{ short, full }], one per source or rule
function groupCredits(metrics, ids) {
  return metrics.flatMap(m => {
    const together = d3.group(ids.filter(id => GROUPS.has(id) && groupOrigin(m, id)), id => JSON.stringify(groupOrigin(m, id)));
    return Array.from(together, ([origin, same]) => {
      const { by, full, rule } = JSON.parse(origin);
      const names = same.map(placeName).join(", ");
      if (by) return { short: `${names}: ${by}`, full: `${names}: ${full}` };
      return {
        short: `${names}: ${ruleText(rule, same)}`,
        full: `${names}: calculated by Orbis Terrarum, ${ruleText(rule, same, true)}, for years when all have data`
      };
    });
  });
}

// "average of its 11 members, weighted by population"
function ruleText(rule, ids, withWeight = false) {
  const members = ids.length > 1 ? "their members" : `its ${GROUPS.get(ids[0]).members.length} members`;
  if (rule === "sum") return `sum of ${members}`;
  if (rule === "median") return `median of ${members}`;
  if (rule === "growth") return `growth of ${members} together`;
  if (rule === "ages") return `from the ages of everyone in ${members}`;
  return `average of ${members}${withWeight && rule in groupData.weights ? `, weighted by ${groupData.weights[rule][0]}` : ""}`;
}

// ---- Choosing one ----
// To compare with a place: the groups it belongs to, from the best known, then the world. Not
// those known to have no data for the indicator.
function comparisonIdeas({ countries, metric }) {
  if (level.isRegions) return [];
  const all = Array.from(GROUPS.keys()).filter(id => store.get(metric.dataKey).groups.get(id) !== null);
  const own = all.filter(id => countries.some(iso3 => GROUPS.get(id).members.includes(iso3)));
  return [...(own.length ? own : all).filter(id => !countries.includes(id)).slice(0, 6), WORLD].filter(id => !countries.includes(id));
}

// The middle of the countries that are on the map, to turn the globe there
function groupCentre(id) {
  const sum = [0, 0, 0];
  GROUPS.get(id).members.filter(iso3 => countryAnchor.has(iso3)).forEach(iso3 => {
    const [lon, lat] = countryAnchor.get(iso3).map(angle => angle * DEG);
    [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)].forEach((v, i) => { sum[i] += v; });
  });
  const [x, y, z] = normalize3(sum);
  return [Math.atan2(y, x) / DEG, Math.asin(z) / DEG];
}

function showMembers(id) {
  focusCountry(id);
  showToast(`${GROUPS.get(id).name}: ${GROUPS.get(id).members.map(placeName).join(", ")}`, null, 9000);
}
