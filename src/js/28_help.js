// =========================================================================
// KEYBOARD SHORTCUTS HELP
// =========================================================================
const helpEl = document.getElementById("help");
function openHelp(section) { // the id of a part to go to, or nothing for the top
  helpEl.classList.add("open");
  const part = typeof section === "string" && document.getElementById(section);
  if (part) part.scrollIntoView();
  else helpEl.querySelector(".help-win").scrollTop = 0;
}
function closeHelp() { helpEl.classList.remove("open"); }
document.getElementById("help-close").addEventListener("click", closeHelp);
helpEl.addEventListener("pointerdown", e => { if (e.target === helpEl) closeHelp(); });
