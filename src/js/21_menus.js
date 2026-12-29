// =========================================================================
// MENUS OF THE TOP BAR — "+ Chart" and "View" (on phones: "+" and the dots, file 36)
// =========================================================================
const evGlobalBox = byId("ev-global");
const evLocalBox = byId("ev-local");
const arcsBox = byId("show-arcs");
const flatMapBox = byId("flat-map");
const darkThemeBox = byId("dark-theme");
const THEME_STORE = "orbis.theme";

function setDarkTheme(on) {
  document.documentElement.dataset.theme = on ? "dark" : "light"; // also set by the page before its first paint
  themeColors.clear();
  document.querySelector('meta[name="theme-color"]').content = themeColor("--bg");
  if (darkThemeBox) darkThemeBox.checked = !!on;
  try {
    localStorage.setItem(THEME_STORE, on ? "dark" : "light");
  } catch (_) { /* ignore */ }
  updateCountryFills();
  redrawGlobe();
  openWindows.forEach(st => whenNear(st, () => renderPopup(st, false)));
  redrawTools();
  if (phone.on) renderPhoneBar();
}

function onEventsChanged() {
  eventsGlobal = evGlobalBox.checked;
  eventsLocal = evLocalBox.checked;
  openWindows.forEach(st => whenNear(st, () => renderPopup(st, false)));
  renderLegendWorld();
}
evGlobalBox.addEventListener("change", onEventsChanged);
evLocalBox.addEventListener("change", onEventsChanged);
arcsBox.addEventListener("change", () => setArcs(arcsBox.checked));
if (flatMapBox) flatMapBox.addEventListener("change", () => setMapMode(flatMapBox.checked ? "flat" : "globe"));
if (darkThemeBox) darkThemeBox.addEventListener("change", () => setDarkTheme(darkThemeBox.checked));

const menus = [["btn-add", "add-menu"], ["btn-view", "view-menu"]].map(([button, panel]) => ({ button: byId(button), panel: byId(panel) }));

function closeMenus(except = null) {
  menus.forEach(({ button, panel }) => {
    if (panel === except) return;
    panel.classList.remove("open");
    button.setAttribute("aria-expanded", "false");
  });
}
menus.forEach(({ button, panel }) => button.addEventListener("click", () => {
  closeMenus(panel);
  button.setAttribute("aria-expanded", String(panel.classList.toggle("open")));
}));
document.addEventListener("click", e => {
  if (!e.target.closest(".menu-wrap")) closeMenus();
});

async function copyEmbedCode() {
  writeViewHash();
  const base = location.href.split("#")[0].split("?")[0];
  const hash = serializeView().replace(/(^|&)embed=1(&|$)/g, "$1").replace(/^&|&$/g, "");
  const src = `${base}?embed=1#${hash}`;
  const code = `<iframe src="${src}" width="960" height="600" style="border:1px solid #1f242b" loading="lazy" title="Orbis Terrarum"></iframe>`;
  try {
    await navigator.clipboard.writeText(code);
    showToast("Embed code copied");
  } catch (_) {
    showToast("Couldn’t copy embed code");
  }
}

const ACTIONS = {
  place: () => searchInput.focus(),
  bubble: () => openBubbleChart(),
  rank: () => openRankings(),
  dist: () => openDistribution(),
  mapPng: () => exportMapPng(),
  mapSvg: () => exportMapSvg(),
  embed: () => copyEmbedCode(),
  link: () => copyViewLink(),
  help: () => openHelp(),
  arrange: () => toggleArrange(),
  reset: () => resetCamera(),
  closeAll: () => closeAllWindows()
};
document.querySelector(".top-bar").addEventListener("click", e => {
  const item = e.target.closest("[data-action]");
  if (!item) return;
  closeMenus();
  ACTIONS[item.dataset.action]();
});
