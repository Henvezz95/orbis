// =========================================================================
// EVENTS MENU (global bands / country crises toggles)
// =========================================================================
const eventsBtn = document.getElementById("btn-events");
const eventsPanel = document.getElementById("events-panel");
const evGlobalBox = document.getElementById("ev-global");
const evLocalBox = document.getElementById("ev-local");

function onEventsChanged() {
  eventsGlobal = evGlobalBox.checked;
  eventsLocal = evLocalBox.checked;
  eventsBtn.classList.toggle("on", eventsGlobal || eventsLocal);
  openWindows.forEach(st => renderPopup(st, false));
  renderLegendWorld();
}

eventsBtn.addEventListener("click", () => {
  const open = eventsPanel.classList.toggle("open");
  // On small screens the panel is fixed full-width, placed under the button
  eventsPanel.style.top = open && window.innerWidth <= 720
    ? `${eventsBtn.getBoundingClientRect().bottom + 6}px`
    : "";
});
evGlobalBox.addEventListener("change", onEventsChanged);
evLocalBox.addEventListener("change", onEventsChanged);
document.addEventListener("click", e => {
  if (!e.target.closest(".events-wrap")) eventsPanel.classList.remove("open");
});
