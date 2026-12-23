// =========================================================================
// KEYBOARD SHORTCUTS HELP
// =========================================================================
const helpEl = document.getElementById("help");
function openHelp() { helpEl.classList.add("open"); }
function closeHelp() { helpEl.classList.remove("open"); }
document.getElementById("help-close").addEventListener("click", closeHelp);
helpEl.addEventListener("pointerdown", e => { if (e.target === helpEl) closeHelp(); });
