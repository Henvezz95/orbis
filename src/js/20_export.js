// =====================  EXPORT (PNG / SVG / CSV)  =====================
const exportMenu = document.createElement("div");
exportMenu.className = "dl-menu";
exportMenu.innerHTML = `<button data-f="png">&#9635; PNG image</button><button data-f="svg">&#9671; SVG image</button><button data-f="video">&#9655; Video or GIF</button><button data-f="csv">&#9636; CSV data</button>`;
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
  else if (b.dataset.f === "svg") exportSvg(exportTarget);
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

// A copy that looks the same outside the page: in an image, and in programs for drawings, which know
// less of SVG than browsers do
function standaloneSvg(svgEl) {
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("font-family", EXPORT_FONT);
  // Crosshairs and surfaces that only react to the pointer
  clone.querySelectorAll("*").forEach(n => {
    if (n.style.display === "none" || n.getAttribute("fill") === "transparent") n.remove();
  });
  clone.querySelectorAll("*").forEach(n => {
    n.style.cursor = "";
    if (!n.getAttribute("style")) n.removeAttribute("style");
    ["class", "pointer-events", "data-iso"].forEach(name => n.removeAttribute(name));
    ["fill", "stroke"].forEach(name => { // always the light theme
      const value = n.getAttribute(name) || "";
      const [, themed] = value.match(/^var\((--[\w-]+)\)$/) || [];
      if (themed) n.setAttribute(name, lightColor(themed));
      else if (SERIES_COLORS_DARK.includes(value)) n.setAttribute(name, SERIES_COLORS[SERIES_COLORS_DARK.indexOf(value)]);
    });
    if (n.getAttribute("dominant-baseline") === "central") {
      n.removeAttribute("dominant-baseline");
      n.setAttribute("dy", "0.35em");
    }
    if (n.getAttribute("paint-order") === "stroke") { // the white edge of a text becomes a text of its own, below it
      n.removeAttribute("paint-order");
      const edge = n.cloneNode(true);
      edge.setAttribute("fill", n.getAttribute("stroke"));
      edge.setAttribute("stroke-linejoin", "round");
      ["stroke", "stroke-width"].forEach(name => n.removeAttribute(name));
      n.before(edge);
    }
  });
  return clone;
}

// A standalone SVG as an image for a canvas; throws if the browser cannot do it
async function imageOfStandalone(svgEl) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svgEl))}`;
  await img.decode();
  return img;
}
const imageOfSvg = svgEl => imageOfStandalone(standaloneSvg(svgEl));

// The chart of a window as a picture of its own, with title, legend and credits: { svg, name, width, height }.
// The svg is a standalone one, as in mapPicture (20_map_svg.js).
function chartPicture(st) {
  const chart = st.chartBox.querySelector("svg");
  if (!chart) {
    showToast("Nothing to export in this window");
    return null;
  }
  const w = +chart.getAttribute("width");
  const h = +chart.getAttribute("height");
  const m = st.metric || activeMetric;
  const isCountry = !st.kind;
  const title = isCountry
    ? `${st.countries.map(c => countryNames.get(c) || c).join(" · ")} — ${m.label}`
    : st.pngTitle();
  const subtitle = isCountry ? `${st.scaleNote ? st.scaleNote.long : m.unit}${viewYear !== null ? ` · marker at ${viewYear}` : ""}` : st.pngSubtitle();
  const source = isCountry ? creditText([m], st.countries) : st.pngSource();
  const legend = isCountry
    ? (st.countries.length > 1 ? st.countries.map(c => ({ color: seriesColor(st, c), text: countryNames.get(c) || c })) : [])
    : st.pngLegend();

  const pad = 18;
  const legendH = legend.length ? 18 * Math.ceil(legend.length / 3) + 4 : 0;
  const width = Math.max(w + pad * 2, 420);
  const titleLines = wrapText(title, Math.floor((width - pad * 2) / 8.5)).slice(0, 3); // 8.5 px per letter
  const headH = 33 + 17 * titleLines.length;
  const creditLines = wrapText(source, Math.floor((width - pad * 2 - 100) / 5.75)); // 5.75 px per letter
  const height = headH + h + legendH + 12 + 12 * creditLines.length + pad;

  const svg = d3.create("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("width", width).attr("height", height);
  svg.append("title").text(title);
  svg.append("rect").attr("x", 1).attr("y", 1).attr("width", width - 2).attr("height", height - 2)
    .attr("fill", "#fafaf6").attr("stroke", "#1f242b").attr("stroke-width", 2);
  const ruler = document.createElement("canvas").getContext("2d");
  const write = (text, x, y, size, color, weight = 400, room = width - pad * 2) => {
    ruler.font = `${weight} ${size}px ${EXPORT_FONT}`;
    return svg.append("text").attr("x", x).attr("y", y).attr("font-size", `${size}px`).attr("font-weight", weight).attr("fill", color)
      .text(fitText(ruler, text, room));
  };
  titleLines.forEach((line, i) => write(line, pad, 26 + 17 * i, 14, "#1c2026", 700));
  write(subtitle, pad, headH - 8, 11, "#5b636e");
  const plot = svg.append("g").attr("transform", `translate(${pad},${headH})`).node();
  plot.append(...chart.cloneNode(true).childNodes);
  const column = (width - pad * 2) / 3;
  legend.forEach((item, i) => {
    const x = pad + (i % 3) * column;
    const y = headH + h + 12 + Math.floor(i / 3) * 18;
    svg.append("rect").attr("x", x).attr("y", y - 8).attr("width", 10).attr("height", 10).attr("fill", item.color);
    write(item.text, x + 15, y + 1, 10.5, "#1c2026", 400, column - 20);
  });
  // Footer: the full credit on the left, the app name on the right
  write("Orbis Terrarum", width - pad, height - 12, 10, "#1c2026", 700).attr("text-anchor", "end");
  creditLines.forEach((line, i) => write(line, pad, height - 12 - 12 * (creditLines.length - 1 - i), 9.5, "#5b636e"));
  return { svg: standaloneSvg(svg.node()), name: slug(title), width, height };
}

const exportSvg = st => savePictureAsSvg(chartPicture(st));
const exportPng = st => savePictureAsPng(chartPicture(st));

function savePictureAsSvg(picture) {
  if (!picture) return;
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(picture.svg)}\n`;
  downloadBlob(new Blob([text], { type: "image/svg+xml;charset=utf-8" }), `${picture.name}.svg`);
  showToast(`Downloaded ${picture.name}.svg`);
}

async function savePictureAsPng(picture) {
  if (!picture) return;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = picture.width * scale;
  canvas.height = picture.height * scale;
  let blob = null;
  try {
    canvas.getContext("2d").drawImage(await imageOfStandalone(picture.svg), 0, 0, canvas.width, canvas.height);
    blob = await new Promise(done => canvas.toBlob(done, "image/png"));
  } catch (_) { /* no blob: said below */ }
  if (!blob) {
    showToast("PNG export failed in this browser");
    return;
  }
  downloadBlob(blob, `${picture.name}.png`);
  showToast(`Downloaded ${picture.name}.png`);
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
