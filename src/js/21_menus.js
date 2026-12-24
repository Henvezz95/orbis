// =========================================================================
// MENUS OF THE TOP BAR — "+ Chart" and "View" (on phones: "+" and the dots, file 36)
// =========================================================================
const evGlobalBox = byId("ev-global");
const evLocalBox = byId("ev-local");
const arcsBox = byId("show-arcs");

function onEventsChanged() {
  eventsGlobal = evGlobalBox.checked;
  eventsLocal = evLocalBox.checked;
  openWindows.forEach(st => whenNear(st, () => renderPopup(st, false)));
  renderLegendWorld();
}
evGlobalBox.addEventListener("change", onEventsChanged);
evLocalBox.addEventListener("change", onEventsChanged);
arcsBox.addEventListener("change", () => setArcs(arcsBox.checked));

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

const ACTIONS = {
  place: () => searchInput.focus(),
  bubble: () => openBubbleChart(),
  rank: () => openRankings(),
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
