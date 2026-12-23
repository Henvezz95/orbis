const toolsBtn = document.getElementById("btn-tools");
const toolsPanel = document.getElementById("tools-panel");
toolsBtn.addEventListener("click", () => {
  const open = toolsPanel.classList.toggle("open");
  toolsPanel.style.top = open && window.innerWidth <= 720 ? `${toolsBtn.getBoundingClientRect().bottom + 6}px` : "";
});
document.addEventListener("click", e => {
  if (!e.target.closest(".tools-wrap")) toolsPanel.classList.remove("open");
});
toolsPanel.addEventListener("click", e => {
  const item = e.target.closest(".tool-item");
  if (!item) return;
  toolsPanel.classList.remove("open");
  runTool(item.dataset.tool);
});
function runTool(tool) {
  if (tool === "bubble") openBubbleChart();
  else if (tool === "rank") openRankings();
  else if (tool === "link" && typeof copyViewLink === "function") copyViewLink();
  else if (tool === "help" && typeof openHelp === "function") openHelp();
}
