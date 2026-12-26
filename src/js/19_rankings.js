// =====================  RANKINGS / BAR CHART RACE  =====================
function openRankings(opts = {}) {
  const width = Math.min(400, (stageEl.clientWidth || 420) - 16);
  const chartH = Math.min(400, Math.max(220, (stageEl.clientHeight || 700) - 230));
  const stageW = stageEl.clientWidth || window.innerWidth;
  const st = createToolWindow("rank", {
    badge: "RNK",
    width,
    chartH,
    pos: opts.pos || {
      x: Math.max(8, stageW - width - 24),
      y: Math.max(14, (stageEl.clientHeight || 700) - chartH - 130)
    },
    controlsHTML: `
      <div class="scale-group rk-mode">
        <button class="scale-btn active" data-mode="top" title="Highest values first">Top</button>
        <button class="scale-btn" data-mode="bottom" title="Lowest values first">Bottom</button>
      </div>
      <select class="tc-select rk-region" title="Filter by region" aria-label="Filter by region"></select>
      <select class="tc-select rk-pop" title="Minimum population" aria-label="Minimum population">
        <option value="0">All sizes</option>
        <option value="1000000">&gt; 1M</option>
        <option value="10000000">&gt; 10M</option>
      </select>
      <span class="tc-note rk-filter"></span>
      <button class="tool-play" title="Play the timeline (bar chart race)">&#9654; Play</button>`,
    footerHTML: `<span class="foot-left rk-foot">Follows the globe's metric and year · click a bar to open its chart</span><span class="delta-pill rk-count"></span>`
  });
  Object.assign(st, {
    mode: opts.mode || "top",
    regionFilter: opts.regionFilter ?? -1,
    minPop: opts.minPop || 0,
    draw: renderRank,
    render: () => renderRank(st),
    onYear: () => updateRank(st, playTimer ? 300 : 450),
    onMetric: () => renderRank(st),
    onSelection: () => updateRank(st, 0),
    csv: () => rankCsv(st),
    pngTitle: () => rankTitle(st),
    pngSubtitle: shown => `${rankYear()} · ${activeMetric.unit}${shown.hasEarlier ? " · * = earlier year" : ""}`,
    pngSource: () => creditText([activeMetric]),
    pngLegend: () => rankLegend(st)
  });
  const regSel = st.el.querySelector(".rk-region");
  regSel.innerHTML = `<option value="-1">All regions</option>` + level.groups.map((g, i) => `<option value="${i}">${escapeHtml(g)}</option>`).join("");
  regSel.value = String(st.regionFilter);
  regSel.addEventListener("change", () => {
    st.regionFilter = parseInt(regSel.value, 10);
    updateRank(st, 400);
  });
  const popSel = st.el.querySelector(".rk-pop");
  popSel.value = String(st.minPop);
  popSel.style.display = level.isRegions ? "none" : "";
  popSel.addEventListener("change", () => {
    st.minPop = parseInt(popSel.value, 10) || 0;
    updateRank(st, 400);
  });
  st.el.querySelectorAll(".rk-mode .scale-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.mode === st.mode);
    b.addEventListener("click", () => {
      st.mode = b.dataset.mode;
      st.el.querySelectorAll(".rk-mode .scale-btn").forEach(x => x.classList.toggle("active", x === b));
      updateRank(st, 500);
    });
  });
  st.el.querySelector(".tool-play").addEventListener("click", togglePlay);
  requestAnimationFrame(() => renderRank(st));
  syncPlayButtons();
  return st;
}

// The same words for the picture, the video and the file name
const rankFilterText = ({ regionFilter, minPop }) => [
  regionFilter >= 0 && level.groups[regionFilter],
  minPop > 0 && `over ${+(minPop / 1e6)}M people`
].filter(Boolean).join(" · ");
const rankTitle = st => [`${st.mode === "top" ? "Highest" : "Lowest"} ${activeMetric.label}`, rankFilterText(st)].filter(Boolean).join(" · ");
const rankLegend = ({ regionFilter }) => level.groups.map((text, i) => ({ color: level.groupColors[i], text }))
  .filter((_, i) => regionFilter < 0 || i === regionFilter);

function rankYear() {
  return viewYear !== null ? viewYear : yearRange.get(activeMetric.dataKey)[1];
}

// All places in order; without a year, each with its latest value
function rankRows(m, mode, year, { regionFilter = -1, minPop = 0 } = {}) {
  const rows = [];
  store.get(m.dataKey).forEach((_, iso3) => {
    if (!level.groupOf.has(iso3)) return;
    if (regionFilter >= 0 && level.groupOf.get(iso3) !== regionFilter) return;
    if (minPop > 0) {
      const pop = pointAtKey(level.sizeKey, iso3, year);
      if (!pop || pop.value < minPop) return;
    }
    const pt = pointAtKey(m.dataKey, iso3, year);
    if (pt) rows.push({ iso3, value: pt.value, year: pt.year });
  });
  rows.sort((a, b) => (mode === "top" ? b.value - a.value : a.value - b.value));
  rows.forEach((d, i) => { d.rank = i + 1; });
  return rows;
}

// The ends of the bars: always with zero
function rankExtent(rows) {
  const lo = Math.min(0, d3.min(rows, d => d.value) ?? 0);
  const hi = Math.max(0, d3.max(rows, d => d.value) ?? 1);
  return [lo, hi === lo ? lo + 1 : hi];
}

const RANK_ROW = 19;
function renderRank(st) {
  if (!st.el.isConnected) return;
  const box = st.chartBox;
  box.querySelectorAll("svg").forEach(n => n.remove());
  const m = activeMetric;
  st.nameEl.textContent = `Rankings · ${m.tab}`;
  showSources(st.sourceEl, [m]);
  const [boxW, boxH] = chartRoom(st, 380, 360);
  const margin = { top: 4, right: 58, bottom: 4, left: 138 };
  const innerW = Math.max(80, boxW - margin.left - margin.right);
  const innerH = Math.max(80, boxH - margin.top - margin.bottom);
  const n = Math.max(5, Math.floor((innerH - (m.worldLine ? 9 : 0)) / RANK_ROW)); // the name of the world's line is below
  // In a picture, a short list fills the height
  const places = st.size ? rankRows(m, st.mode, viewYear, st).length : n;
  const rowH = places < n ? Math.min(26, innerH / (places + 0.7)) : st.size ? (innerH - (m.worldLine ? 9 : 0)) / n : RANK_ROW;
  const svgSel = d3.select(box).append("svg").attr("viewBox", `0 0 ${boxW} ${boxH}`).attr("width", boxW).attr("height", boxH);
  const g = svgSel.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
  const watermark = g.append("text")
    .attr("x", innerW + margin.right - 6).attr("y", innerH - 6).attr("text-anchor", "end")
    .attr("font-size", `${Math.round(Math.min(72, innerH * 0.22))}px`).attr("font-weight", "800")
    .attr("fill", "var(--ink)").attr("opacity", 0.08).attr("pointer-events", "none");
  st.view = {
    m, innerW, innerH, rowH, watermark,
    n,
    refG: g.append("g"),
    barsG: g.append("g")
  };
  updateRank(st, 0);
}

function updateRank(st, duration) {
  const v = st.view;
  if (!v || !st.el.isConnected) return;
  const m = v.m;
  const year = rankYear();
  v.watermark.text(year);
  const all = rankRows(m, st.mode, viewYear === null ? null : year, st);
  st.allRows = all;
  st.el.querySelector(".rk-filter").textContent = rankFilterText(st); // on phones, where the choices are in a panel
  const selected = windowCountryColors();
  const pinnedOutside = all.slice(v.n).filter(d => selected.has(d.iso3)).slice(0, 3);
  const topCount = pinnedOutside.length ? Math.max(3, v.n - pinnedOutside.length) : v.n;
  const rows = [...all.slice(0, topCount), ...pinnedOutside];
  st.hasEarlier = viewYear !== null && rows.some(d => d.year !== year);
  st.el.querySelector(".rk-count").textContent = `${all.length} ${level.many}`;

  v.refG.selectAll("line.rk-pin-sep").remove();
  if (pinnedOutside.length) {
    v.refG.append("line").attr("class", "rk-pin-sep")
      .attr("x1", -132).attr("x2", v.innerW + 52)
      .attr("y1", topCount * v.rowH).attr("y2", topCount * v.rowH)
      .attr("stroke", "var(--plot-stroke)").attr("stroke-dasharray", "3,2");
  }

  const [lo, hi] = rankExtent(rows);
  const x = d3.scaleLinear().domain([lo, hi]).range([0, v.innerW]);
  const ease = playTimer ? d3.easeLinear : d3.easeCubicOut;

  // World reference line (for averages / rates)
  const world = m.worldLine ? pointAtKey(m.dataKey, level.aggregate, viewYear === null ? null : year) : null;
  const ref = v.refG.selectAll("g.wref").data(world && world.value >= lo && world.value <= hi ? [world.value] : []);
  ref.exit().remove();
  const refEnter = ref.enter().append("g").attr("class", "wref");
  refEnter.append("line").attr("y1", 0).attr("stroke", "var(--ref-line)").attr("stroke-dasharray", "4,3");
  refEnter.append("text").attr("font-size", "8.5px").attr("fill", "var(--muted)").attr("text-anchor", "middle");
  const refAll = refEnter.merge(ref);
  refAll.select("line").attr("y2", rows.length * v.rowH)
    .transition().duration(duration).ease(ease).attr("x1", d => x(d)).attr("x2", d => x(d));
  refAll.select("text").attr("y", rows.length * v.rowH + 10).text(d => `${level.aggregateName} ${m.fmtShort(d)}`)
    .transition().duration(duration).ease(ease).attr("x", d => x(d));

  const bars = v.barsG.selectAll("g.rk").data(rows, d => d.iso3);
  bars.exit().transition().duration(duration).ease(ease)
    .attr("transform", `translate(0,${v.n * v.rowH + 10})`).style("opacity", 0).remove();
  const enter = bars.enter().append("g").attr("class", "rk")
    .attr("transform", `translate(0,${v.n * v.rowH + 10})`).style("opacity", 0)
    .style("cursor", "pointer")
    .on("click", (event, d) => {
      focusCountry(d.iso3);
      if (event.shiftKey) addToFrontWindow(d.iso3);
      else openCountryWindow(d.iso3);
    });
  enter.append("title").text(d => [countryNames.get(d.iso3), level.parentName(d.iso3)].filter(Boolean).join(", "));
  enter.append("rect").attr("class", "rk-bar").attr("y", 2).attr("height", v.rowH - 4).attr("x", x(0)).attr("width", 0);
  enter.append("text").attr("class", "rk-rank").attr("x", -132).attr("y", v.rowH / 2 + 3.5)
    .attr("font-size", "9.5px").attr("fill", "var(--soft-text)");
  enter.append("text").attr("class", "rk-name").attr("x", -6).attr("y", v.rowH / 2 + 3.5)
    .attr("text-anchor", "end").attr("font-size", "10.5px");
  enter.append("text").attr("class", "rk-val").attr("fill", "var(--text)").attr("y", v.rowH / 2 + 3.5).attr("font-size", "10px").attr("font-weight", "700");

  const merged = enter.merge(bars);
  merged.transition().duration(duration).ease(ease)
    .attr("transform", (d, i) => `translate(0,${i * v.rowH})`).style("opacity", 1);
  merged.select(".rk-bar")
    .attr("fill", d => regionColor(d.iso3))
    .attr("stroke", d => (selected.has(d.iso3) ? "var(--ink)" : "none"))
    .attr("stroke-width", 1.6)
    .transition().duration(duration).ease(ease)
    .attr("x", d => x(Math.min(0, d.value)))
    .attr("width", d => Math.max(1, Math.abs(x(d.value) - x(0))));
  merged.select(".rk-rank").text(d => `#${d.rank}`);
  merged.select(".rk-name")
    .text(d => shortName(d.iso3, 17))
    .attr("font-weight", d => (selected.has(d.iso3) ? 800 : 400))
    .attr("fill", d => selected.get(d.iso3) || "var(--text)");
  merged.select(".rk-val")
    .text(d => `${m.fmtShort(d.value)}${viewYear !== null ? (d.year !== year ? "*" : "") : year - d.year > CARRY_YEARS ? ` (${d.year})` : ""}`)
    .transition().duration(duration).ease(ease)
    .attr("x", d => x(Math.max(0, d.value)) + 4);
  st.el.querySelector(".rk-foot").textContent = viewYear === null
    ? "Latest values · click a bar for its chart"
    : `${year} · * = earlier year · click a bar for its chart`;
}

function rankCsv(st) {
  const m = activeMetric;
  const year = rankYear();
  const header = ["rank", level.codeHeader, level.one, level.isRegions ? "country" : "region", "year", `${m.label} (${m.unit})`];
  const lines = (st.allRows || []).map(r => [r.rank, r.iso3, countryNames.get(r.iso3) || r.iso3, level.isRegions ? level.parentName(r.iso3) : level.groups[level.groupOf.get(r.iso3)], r.year, r.value]);
  return { header, lines, name: `${slug(rankTitle(st))}-${year}` };
}
