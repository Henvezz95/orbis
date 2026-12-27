// =========================================================================
// NOTES ON THE DATA — the "i" under a chart: what the indicator measures, in its publisher's
//     words if it is downloaded. It is red when there is more to know: figures that are contested, estimated, or
//     joined or calculated from several sources, and errors that were left out.
//     For places with disputed borders, it also says how the map draws them.
//     Written by hand in data/notes.json; the World Bank's own remarks on single countries are
//     collected by scripts/prepare_notes.py. For groups the text is worked out here.
// =========================================================================
const DATA_NOTES = BUNDLE.notes.notes.map(note => ({
  ...note,
  matches: new RegExp(note.topics.split(" ").map(topic => `^(${BUNDLE.notes.topics[topic]})`).join("|")),
  sources: note.sources.split(" ").map(key => BUNDLE.notes.sources[key])
}));
const BORDER_NOTES = new Map(BUNDLE.notes.borders.flatMap(({ places, text, sources }) =>
  places.split(" ").map(place => [place, { place, text, sources: sources.split(" ").map(key => BUNDLE.notes.sources[key]) }])));
const WORLD_BANK_NOTES = BUNDLE.notes.worldBank;
const WORLD_BANK_SOURCE = [BUNDLE.notes.sources.wb];
const codeOf = m => m.wbCode || m.key;
const definitionOf = m => [m.about || []].flat(); // one text, or a definition and a footnote

// A note that several indicators of Our World in Data share; without a source of its own: their page
function aboutNote(key, page) {
  const { text, sources } = BUNDLE.notes.about[key];
  return { text, sources: sources ? sources.split(" ").map(name => BUNDLE.notes.sources[name]) : [["Our World in Data", page]] };
}

function worldBankRemarks(code, id) {
  const { exchange, ppp, joined, breaks } = WORLD_BANK_NOTES;
  const remarks = [];
  if (code === "SP.POP.TOTL" && joined[id]) {
    remarks.push(`Joined from two sources: UN estimates until ${joined[id] - 1}, the national statistics office from ${joined[id]}.`);
  }
  if (code === "SP.POP.TOTL" && breaks[id]) {
    remarks.push(`The World Bank marks a break in ${breaks[id].replace(/, (\d+)$/, " and $1")}: the figures before and after are not fully comparable.`);
  }
  const isPpp = /\.PP\./.test(code);
  if (isPpp && ppp.split(" ").includes(id)) {
    remarks.push("There is no survey of local prices behind this PPP rate: the World Bank estimates it with a statistical model.");
  }
  if (!isPpp && /^(NY|NE|NV)\..*\.CD$/.test(code) && id in exchange) {
    remarks.push(`This country has had more than one exchange rate. ${exchange[id] ? `For ${exchange[id]}` : "For some years"} the World Bank converts to dollars at its own estimate, not at the official rate.`);
  }
  return remarks;
}

// The app calculates these from what the IMF publishes
const CALCULATED_FILLS = {
  gdp_real: " Calculated from the IMF’s growth rates.",
  gdppc: " Calculated from the IMF’s growth rates.",
  gdp_ppp: " Calculated from the IMF’s GDP per person at PPP and its number of people."
};
function fillNotesFor(m, id) {
  const fill = fillsOf(m).get(id);
  if (!fill) return [];
  const { name, url } = OTHER_SOURCES[fill.by];
  const main = m.key === "u5mr" ? "UN IGME" : "the World Bank";
  const text = isAllFilled(m, id)
    ? `Figures of the ${name}, because ${main} does not have ${BUNDLE.replaced.includes(id) ? "all the years" : "any"}.`
    : `${rangesText(fill.years)}: from the ${name}, because ${main} has no figures.`;
  return [{ place: id, text: text + ((fill.by === "imf" && CALCULATED_FILLS[m.dataKey]) || ""), sources: [[name, url]] }];
}

// How the figures of a group were made: published elsewhere, calculated, or with a few projections
function groupRemarks(m, id) {
  const origin = groupOrigin(m, id);
  if (origin && origin.by) {
    return [`The group’s own figure, published by ${origin.by === "World Bank" ? "the World Bank" : origin.by}. The figures of the countries have other sources.`];
  }
  if (origin) {
    return [`The sources have no figure for this group, so Orbis Terrarum calculates one: ${ruleText(origin.rule, [id], true)}, only for the years when all of them have data.`];
  }
  const entry = store.get(m.dataKey).get(id);
  const limit = BUNDLE.lastRecorded[codeOf(m)];
  if (!entry || !limit || entry.latest.year <= limit[0]) return [];
  const { places, share } = projectedPart(limit, GROUPS.get(id).members);
  if (!places.length) return [];
  return [`Published by the World Bank. After ${limit[0]} it includes UN projections for ${places.map(placeName).join(", ")}: ${fmtTrim(+(share * 100).toPrecision(1))}% of the people in the group.`];
}

// What Eurostat and the OECD mark in the figures of a region or its country
const REGION_MARKS = {
  b: years => `Break in the series in ${years}: the figures before and after are not fully comparable.`,
  d: years => `Another definition than elsewhere in ${years}.`,
  u: years => `Less reliable in ${years}, usually because the survey reached few people.`,
  e: years => `Estimated in ${years}.`,
  p: years => `Still provisional in ${years}.`
};
const MINOR_MARKS = "ep"; // the "i" stays grey for these
const andYears = years => years.replace(/, ([^,]*)$/, " and $1");

function regionRemarks(m, id) {
  const isHere = places => places.split(" ").some(place => place === id || place === `${m.countryOf.get(id) || id}*`);
  const marks = m.flags.filter(([, , places]) => isHere(places));
  const leftOut = (list, minor) => list.filter(([, , places]) => isHere(places)).map(([years, why]) => ({ text: `Left out: ${andYears(years)}. ${why}.`, minor }));
  return [
    ...leftOut(m.removedPlaces, false),
    ...leftOut(m.notShown, true),
    ...(marks.length ? [{
      text: marks.map(([mark, years]) => REGION_MARKS[mark](andYears(years))).join(" "),
      minor: marks.every(([mark]) => MINOR_MARKS.includes(mark))
    }] : [])
  ];
}

// Figures that are not as the source has them: always shown, but the "i" is red only if they are in the chart
function correctionNotes(m, ids) {
  return (m.corrections || []).map(([years, why, places]) => {
    const place = places.split(" ")[0].replace(/[*+]$/, "");
    return { place, text: `Corrected: ${andYears(years)}. ${why}.`, minor: !ids.some(id => (m.countryOf.get(id) || id) === place), sources: [] };
  });
}

// The same remark for several places is written once
function regionNotes(m, ids) {
  if (!m.flags) return [];
  const byText = new Map();
  ids.forEach(id => regionRemarks(m, id).forEach(({ text, minor }) => {
    if (!byText.has(text)) byText.set(text, { places: [], text, minor, sources: [] });
    byText.get(text).places.push(id);
  }));
  return Array.from(byText.values());
}

const noteTitle = note => (note.places || (note.place ? [note.place] : [])).map(placeName).join(", ");

// [{ place or places, text, sources: [[name, url], ...], minor }]
function dataNotes(m, ids) {
  const code = codeOf(m);
  // Some notes on a country also explain the figures of its regions
  const isAbout = (note, id) => note.place === id || (note.regions && level.isRegions && level.countryOf.get(id) === note.place);
  const written = id => DATA_NOTES.filter(note => note.matches.test(code) && ids.find(other => isAbout(note, other)) === id);
  const aboutPlaces = ids.flatMap(id => (GROUPS.has(id)
    ? groupRemarks(m, id).map(text => ({ place: id, text, sources: [] }))
    : [...fillNotesFor(m, id),
      ...written(id),
      ...(m.removed && m.removed.has(id) ? [{ place: id, text: m.removed.get(id), sources: [] }] : []),
      ...worldBankRemarks(code, id).map(text => ({ place: id, text, sources: WORLD_BANK_SOURCE }))]));
  return [...aboutPlaces, ...correctionNotes(m, ids), ...regionNotes(m, ids), ...DATA_NOTES.filter(note => !note.place && note.matches.test(code)), ...(m.notes || [])];
}

const borderNotes = ids => ids.filter(id => BORDER_NOTES.has(id)).map(id => BORDER_NOTES.get(id));

// ---- The panel: from the bottom on phones, beside the button elsewhere ----
const notesMenu = makeEl("div", "menu notes-menu");
notesMenu.setAttribute("role", "dialog");
notesMenu.setAttribute("aria-label", "About this data");
document.body.appendChild(notesMenu);
let notesButton = null; // the one that opened it

function fillNotes(panel, { metric, countries }) {
  const [aboutData, aboutBorders] = [dataNotes(metric, countries), borderNotes(countries)];
  const definition = definitionOf(metric);
  if (definition.length) {
    const sources = metric.aboutSource ? [metric.aboutSource] : [];
    addNotes(panel, definition.map((text, i) => ({ text, sources: i === definition.length - 1 ? sources : [] })), "What it measures");
    if (aboutData.length) panel.append(makeEl("div", "notes-part", "Good to know"));
  }
  addNotes(panel, aboutData, metric.label);
  if (aboutData.length) addHelpLink(panel, "How the data is chosen ›", "help-data");
  if (!aboutBorders.length) return;
  panel.append(makeEl("div", "notes-part", "On the map"));
  addNotes(panel, aboutBorders);
  panel.append(makeEl("p", "notes-disclaimer", "Borders and names on the map express no opinion on the status of any territory."));
  addHelpLink(panel, "How the borders are drawn ›", "help-borders");
}

function addNotes(panel, notes, generalTitle) {
  let place;
  notes.forEach(note => {
    const block = makeEl("div", "data-note");
    const title = noteTitle(note) || generalTitle;
    if (title !== place) block.append(makeEl("b", "", title));
    place = title;
    block.append(makeEl("p", "", note.text));
    if (note.sources.length) {
      const credit = makeEl("small", "", note.sources.length > 1 ? "Sources: " : "Source: ");
      note.sources.forEach(([name, url], i) => {
        const link = makeEl("a", "", name);
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener";
        credit.append(i ? ", " : "", link);
      });
      block.append(credit);
    }
    panel.append(block);
  });
}

function addHelpLink(panel, text, section) {
  const link = makeEl("button", "notes-more", text);
  link.addEventListener("click", () => {
    closeDataNotes();
    closePhonePanel();
    openHelp(section);
  });
  panel.append(link);
}

function openDataNotes(state) {
  if (phone.on) {
    openPhonePanel(`notes-${state.id}`, "bottom", panel => {
      panel.append(panelTitle("About this data"));
      fillNotes(panel, state);
    });
    return;
  }
  const wasOpen = notesButton === state.notesBtn;
  closeDataNotes();
  if (wasOpen) return;
  notesButton = state.notesBtn;
  notesButton.setAttribute("aria-expanded", "true");
  notesMenu.textContent = "";
  notesMenu.append(makeEl("div", "notes-title", "About this data"));
  fillNotes(notesMenu, state);
  notesMenu.classList.add("open");
  notesMenu.scrollTop = 0;
  // Below the button if there is room, or else above it
  const { left, top, bottom } = notesButton.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = notesMenu;
  const below = bottom + 6 + height <= window.innerHeight - 8;
  notesMenu.style.left = `${Math.max(8, Math.min(left - 10, window.innerWidth - width - 8))}px`;
  notesMenu.style.top = `${Math.max(8, below ? bottom + 6 : top - 6 - height)}px`;
}

function closeDataNotes() {
  if (notesButton) notesButton.setAttribute("aria-expanded", "false");
  notesButton = null;
  notesMenu.classList.remove("open");
}
document.addEventListener("pointerdown", e => {
  if (!e.target.closest(".notes-menu, .notes-btn")) closeDataNotes();
});
