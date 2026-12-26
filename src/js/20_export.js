// =====================  DOWNLOADS  =====================
// The menu of a chart window: pictures and videos in a window of their own (20_save_window.js), data at once
const exportMenu = document.createElement("div");
exportMenu.className = "dl-menu";
exportMenu.innerHTML = `<button data-f="picture"></button><button data-f="csv">&#9636; CSV data</button>`;
document.body.appendChild(exportMenu);
let exportTarget = null;

function openExportMenu(st, btn) {
  const r = btn.getBoundingClientRect();
  exportTarget = st;
  exportMenu.querySelector("[data-f='picture']").textContent = `\u25A3 ${pictureWord(st)}…`;
  exportMenu.style.top = `${r.bottom + 4}px`;
  exportMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - 176, r.right - 166))}px`;
  exportMenu.classList.add("open");
}

exportMenu.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !exportTarget) return;
  exportMenu.classList.remove("open");
  if (b.dataset.f === "csv") exportCsv(exportTarget);
  else openSaveWindow(exportTarget);
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".dl-menu, .popup-dl")) exportMenu.classList.remove("open");
});

function slug(text) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function csvCell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(+v.toPrecision(8)) : "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Country / comparison windows: one column per country (+ world), one row per year
function countryWindowCsv(st) {
  const m = st.metric;
  const cols = st.countries.filter(iso3 => store.get(m.dataKey).has(iso3));
  if (m.worldLine && store.get(m.dataKey).has(level.aggregate) && !cols.includes(level.aggregate)) cols.push(level.aggregate);
  const years = new Set();
  cols.forEach(iso3 => store.get(m.dataKey).get(iso3).points.forEach(p => years.add(p.year)));
  const header = ["year", ...cols.map(iso3 => `${countryNames.get(iso3) || iso3} (${iso3})`)];
  const lines = Array.from(years).sort((a, b) => a - b).map(y => [y, ...cols.map(iso3 => {
    const v = store.get(m.dataKey).get(iso3).byYear.get(y);
    return v === undefined ? null : v;
  })]);
  return { header, lines, name: `${st.countries.map(c => c.toLowerCase()).join("-")}-${slug(m.label)}` };
}

function exportCsv(st) {
  const data = st.csv ? st.csv() : countryWindowCsv(st);
  if (!data) return;
  const metrics = st.kind === "bubble" ? bubbleMetrics(st) : [st.metric || activeMetric];
  const meta = metrics.map(m => `# ${m.label} — ${m.unit}. ${creditText([m], st.countries)}\n`).join("");
  const notes = st.kind ? [] : dataNotes(metrics[0], st.countries);
  const remarks = notes.map(note => `# ${note.place ? placeName(note.place) : "Note"}: ${note.text}\n`).join("");
  const text = meta + remarks + [data.header, ...data.lines].map(row => row.map(csvCell).join(",")).join("\n") + "\n";
  downloadBlob(new Blob([text], { type: "text/csv;charset=utf-8" }), `${slug(data.name)}.csv`);
  showToast(`Downloaded ${slug(data.name)}.csv`);
}

// Small transient notice at the bottom of the screen
const toastEl = document.createElement("div");
toastEl.className = "toast";
document.body.appendChild(toastEl);
let toastTimer = null;
function showToast(text, action = null, time = action ? 6000 : 2600) { // action: { label, run }
  toastEl.textContent = text;
  toastEl.classList.toggle("has-action", !!action);
  if (action) {
    const button = document.createElement("button");
    button.textContent = action.label;
    button.addEventListener("click", () => {
      toastEl.classList.remove("show");
      action.run();
    });
    toastEl.append(button);
  }
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), time);
}
