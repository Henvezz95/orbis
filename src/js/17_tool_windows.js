// =========================================================================
// TOOL WINDOWS — bubble chart (Gapminder style) and rankings (bar chart race)
//     Same window chrome as country windows (drag, resize, close, export),
//     but kept in their own registry: they never merge or draw arcs.
// =========================================================================
const toolWindows = new Map(); // id -> state
const regionColor = iso3 => (level.groupOf.has(iso3) ? level.groupColors[level.groupOf.get(iso3)] : "#9aa1a9");

// Countries shown in country windows, with their series color (front window wins)
function windowCountryColors() {
  const out = new Map();
  Array.from(openWindows.values())
    .sort((a, b) => (+a.el.style.zIndex || 0) - (+b.el.style.zIndex || 0))
    .forEach(st => st.countries.forEach(iso3 => out.set(iso3, seriesColor(st, iso3))));
  return out;
}

function shortName(iso3, max = 18) {
  const n = countryNames.get(iso3) || iso3;
  return n.length > max ? `${n.slice(0, max - 1)}…` : n;
}

// Short label for tight spots: the ISO code of a country, the name of a region
function placeCode(id) {
  return level.groupOf.has(id) && level.isRegions ? shortName(id, 14) : id;
}

function createToolWindow(kind, { badge, width, chartH, controlsHTML, legendHTML = "", footerHTML, pos }) {
  const id = ++windowUid;
  const winEl = document.createElement("div");
  winEl.className = `popup-win tool-win tool-${kind}`;
  winEl.style.width = `${width}px`;
  winEl.style.left = `${pos.x}px`;
  winEl.style.top = `${pos.y}px`;
  bringToFront(winEl);
  winEl.innerHTML = `
    <div class="popup-header">
      <div class="popup-title">
        <span class="popup-iso">${badge}</span>
        <span class="popup-name"></span>
      </div>
      <div class="popup-actions">
        <button class="popup-dl" title="Download as PNG image or CSV data">&#10515;</button>
        <button class="popup-opts" title="Chart options" aria-label="Chart options">${OPTIONS_ICON}</button>
        <button class="popup-close" title="Close">×</button>
      </div>
    </div>
    <div class="tool-controls">${controlsHTML}</div>
    <div class="popup-chart-box">
      <div class="chart-hover-tag"></div>
    </div>
    ${legendHTML}
    <div class="popup-footer">${footerHTML}</div>
    <div class="source-line"><span class="source-names"></span></div>
    <div class="rz rz-nw" data-dir="nw"></div>
    <div class="rz rz-ne" data-dir="ne"></div>
    <div class="rz rz-sw" data-dir="sw"></div>
    <div class="rz rz-se" data-dir="se" title="Drag to resize · double-click to reset"></div>
  `;
  popupsLayer.appendChild(winEl);
  const st = {
    id,
    kind,
    el: winEl,
    headerEl: winEl.querySelector(".popup-header"),
    nameEl: winEl.querySelector(".popup-name"),
    chartBox: winEl.querySelector(".popup-chart-box"),
    sourceEl: winEl.querySelector(".source-names"),
    countries: [],
    defaultWidth: width,
    defaultChartH: chartH
  };
  st.chartBox.style.height = `${chartH}px`;
  toolWindows.set(id, st);
  makeDraggable(st);
  makeResizable(st);
  winEl.querySelector(".popup-close").addEventListener("click", () => closeToolWindow(st));
  winEl.querySelector(".popup-dl").addEventListener("click", (e) => openExportMenu(st, e.currentTarget));
  winEl.querySelector(".popup-opts").addEventListener("click", () => openChartOptions(st));
  windowsChanged();
  if (phone.on) revealCard(winEl);
  return st;
}

function closeToolWindow(st) {
  const gi = measureGroups.indexOf(st.measureBtns);
  if (gi >= 0) measureGroups.splice(gi, 1);
  st.el.remove();
  toolWindows.delete(st.id);
  windowsChanged();
}

function centredPos(width, height) {
  const stageW = stageEl.clientWidth || window.innerWidth;
  const stageH = stageEl.clientHeight || window.innerHeight;
  return {
    x: Math.max(8, Math.round((stageW - width) / 2)),
    y: Math.max(8, Math.min(40, Math.round((stageH - height) / 2)))
  };
}

// Axis choices: starred indicators, the others already loaded, and a way to the full list
const MORE_INDICATORS = "more";
function metricOptionsHTML(selected) {
  const group = (label, metrics) => (metrics.length
    ? `<optgroup label="${label}">${metrics.map(m =>
      `<option value="${m.key}"${m.key === selected ? " selected" : ""}>${escapeHtml(shorten(m.tab, 40))}</option>`).join("")}</optgroup>`
    : "");
  const loaded = Array.from(METRIC_BY_KEY.values()).filter(m => INDICATOR_BY_KEY.get(m.key).level === level.id);
  const stars = loaded.filter(m => isStarred(m.key));
  return group("★ Starred", stars) + group("Others", loaded.filter(m => !stars.includes(m))) +
    `<option value="${MORE_INDICATORS}">All indicators…</option>`;
}

function syncPlayButtons() {
  document.querySelectorAll(".tool-play").forEach(b => {
    b.innerHTML = playTimer ? "&#10074;&#10074; Pause" : "&#9654; Play";
    b.classList.toggle("active", !!playTimer);
  });
}

function toolHover(st, html, x, y) {
  const tag = st.chartBox.querySelector(".chart-hover-tag");
  if (!html) {
    tag.style.display = "none";
    return;
  }
  tag.classList.add("multi");
  tag.innerHTML = html;
  tag.style.display = "block";
  const boxW = st.chartBox.clientWidth;
  const tagW = tag.offsetWidth || 140;
  tag.style.left = `${Math.max(4, Math.min(boxW - tagW - 4, x + 14))}px`;
  // On phones above the finger, or below it when there is no room
  const above = y - tag.offsetHeight - 14;
  tag.style.top = `${phone.on ? (above >= 0 ? above : y + 16) : Math.max(4, y - 10)}px`;
}

// ---- shared helpers for value lookups and robust axis extents ----
function pointAtKey(dataKey, iso3, year) {
  const e = store.get(dataKey) && store.get(dataKey).get(iso3);
  if (!e) return null;
  if (year === null) return e.latest;
  for (let y = year; y >= year - CARRY_YEARS; y--) {
    const v = e.byYear.get(y);
    if (v !== undefined) return { year: y, value: v };
  }
  return null;
}

const extentCache = new Map(); // dataKey -> { lo, hi, loPos, allPositive }
function seriesExtent(dataKey) {
  if (extentCache.has(dataKey)) return extentCache.get(dataKey);
  const vals = [];
  store.get(dataKey).forEach((e, iso3) => {
    if (!level.groupOf.has(iso3)) return;
    e.points.forEach(p => vals.push(p.value));
  });
  vals.sort(d3.ascending);
  const pos = vals.filter(v => v > 0);
  // Show every value at its true position, unless a few outliers would squash all the others
  const trim = (sorted, transform) => {
    const full = [sorted[0], sorted[sorted.length - 1]];
    const core = [d3.quantileSorted(sorted, 0.002), d3.quantileSorted(sorted, 0.998)];
    const span = ([a, b]) => transform(b) - transform(a);
    return span(full) <= 1.6 * span(core) ? full : core;
  };
  const [lo, hi] = trim(vals, Number);
  const out = {
    lo,
    hi,
    loPos: pos.length ? trim(pos, Math.log)[0] : null, // ends of a log axis
    hiPos: pos.length ? trim(pos, Math.log)[1] : null,
    allPositive: vals.length > 0 && vals[0] > 0
  };
  extentCache.set(dataKey, out);
  return out;
}
