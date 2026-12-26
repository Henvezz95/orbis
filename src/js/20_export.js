// =====================  EXPORT (PNG / CSV)  =====================
const exportMenu = document.createElement("div");
exportMenu.className = "dl-menu";
exportMenu.innerHTML = `<button data-f="png">&#9635; PNG image</button><button data-f="video">&#9655; Video or GIF</button><button data-f="csv">&#9636; CSV data</button>`;
document.body.appendChild(exportMenu);
let exportTarget = null;

function openExportMenu(st, btn) {
  const r = btn.getBoundingClientRect();
  exportTarget = st;
  exportMenu.querySelector("[data-f='video']").hidden = !st.kind; // only charts that play through the years
  exportMenu.style.top = `${r.bottom + 4}px`;
  exportMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - 150, r.right - 140))}px`;
  exportMenu.classList.add("open");
}

exportMenu.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !exportTarget) return;
  exportMenu.classList.remove("open");
  if (b.dataset.f === "png") exportPng(exportTarget);
  else if (b.dataset.f === "video") openVideo(exportTarget);
  else exportCsv(exportTarget);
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

function wrapText(text, maxChars) {
  const lines = [""];
  text.split(" ").forEach(word => {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length > maxChars) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  });
  return lines;
}

const EXPORT_FONT = "Menlo, Consolas, 'DejaVu Sans Mono', monospace";

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

// An SVG chart as an image for a canvas; throws if the browser cannot do it
async function imageOfSvg(svgEl) {
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("font-family", EXPORT_FONT);
  // CSS variables don't resolve inside an <img>: inline the ones charts use
  const marker = getComputedStyle(document.documentElement).getPropertyValue("--marker").trim() || "#39424e";
  clone.querySelectorAll("[stroke='var(--marker)']").forEach(n => n.setAttribute("stroke", marker));
  clone.querySelectorAll("[fill='var(--marker)']").forEach(n => n.setAttribute("fill", marker));
  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await img.decode();
  return img;
}

async function exportPng(st) {
  const svgEl = st.chartBox.querySelector("svg");
  if (!svgEl) {
    showToast("Nothing to export in this window");
    return;
  }
  const w = +svgEl.getAttribute("width");
  const h = +svgEl.getAttribute("height");
  let img;
  try {
    img = await imageOfSvg(svgEl);
  } catch (_) {
    showToast("PNG export failed in this browser");
    return;
  }

  const m = st.metric || activeMetric;
  const isCountry = !st.kind;
  const title = isCountry
    ? `${st.countries.map(c => countryNames.get(c) || c).join(" · ")} — ${m.label}`
    : st.pngTitle();
  const subtitle = isCountry ? `${m.unit}${viewYear !== null ? ` · marker at ${viewYear}` : ""}` : st.pngSubtitle();
  const source = isCountry ? creditText([m], st.countries) : st.pngSource();
  const legend = isCountry
    ? (st.countries.length > 1 ? st.countries.map(c => ({ color: seriesColor(st, c), text: countryNames.get(c) || c })) : [])
    : st.pngLegend();

  const pad = 18;
  const scale = 2;
  const headH = 50;
  const legendH = legend.length ? 18 * Math.ceil(legend.length / 3) + 4 : 0;
  const W = Math.max(w + pad * 2, 420);
  const mono = EXPORT_FONT;
  const brand = "Orbis Terrarum";
  const creditLines = wrapText(source, Math.floor((W - pad * 2 - 100) / 5.75)); // 5.75 px per letter
  const footH = 12 + 12 * creditLines.length;
  const H = headH + h + legendH + footH + pad;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fafaf6";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#1f242b";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);
  const fit = (text, maxW) => fitText(ctx, text, maxW);
  ctx.fillStyle = "#1c2026";
  ctx.font = `bold 14px ${mono}`;
  ctx.fillText(fit(title, W - pad * 2), pad, 26);
  ctx.fillStyle = "#5b636e";
  ctx.font = `11px ${mono}`;
  ctx.fillText(fit(subtitle, W - pad * 2), pad, 42);
  ctx.drawImage(img, pad, headH, w, h);
  ctx.font = `10.5px ${mono}`;
  legend.forEach((item, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const lx = pad + col * ((W - pad * 2) / 3);
    const ly = headH + h + 12 + row * 18;
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, ly - 8, 10, 10);
    ctx.fillStyle = "#1c2026";
    ctx.fillText(fit(item.text, (W - pad * 2) / 3 - 20), lx + 15, ly + 1);
  });
  // Footer: the full credit on the left, the app name on the right
  ctx.font = `bold 10px ${mono}`;
  ctx.fillText(brand, W - pad - ctx.measureText(brand).width, H - 12);
  ctx.fillStyle = "#5b636e";
  ctx.font = `9.5px ${mono}`;
  creditLines.forEach((line, i) => ctx.fillText(line, pad, H - 12 - 12 * (creditLines.length - 1 - i)));

  canvas.toBlob(blob => {
    if (!blob) {
      showToast("PNG export failed in this browser");
      return;
    }
    const name = `${slug(title)}.png`;
    downloadBlob(blob, name);
    showToast(`Downloaded ${name}`);
  }, "image/png");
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
