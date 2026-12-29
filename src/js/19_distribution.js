// =====================  DISTRIBUTION / STRIP PLOT  =====================
function openDistribution(opts = {}) {
  const width = Math.min(540, (stageEl.clientWidth || 580) - 16);
  const chartH = Math.min(340, Math.max(210, (stageEl.clientHeight || 680) - 250));
  const st = createToolWindow("dist", {
    badge: "DST",
    width,
    chartH,
    pos: opts.pos || centredPos(width, chartH + 120),
    controlsHTML: `
      <button class="tool-toggle dst-log" title="Logarithmic horizontal axis">log</button>
      <span class="tc-note dst-metric"></span>
      <button class="tool-play" title="Play the timeline">&#9654; Play</button>`,
    footerHTML: `<span class="foot-left dst-foot">Ticks show regional medians · click a dot to open its chart</span><span class="delta-pill dst-count"></span>`
  });
  Object.assign(st, {
    useLog: opts.useLog !== undefined ? opts.useLog : null,
    draw: renderDist,
    render: () => renderDist(st),
    onYear: () => updateDist(st, playTimer ? 300 : 400),
    onMetric: () => { st.useLog = null; renderDist(st); },
    onSelection: () => updateDist(st, 0),
    csv: () => distCsv(st),
    pngTitle: () => `Distribution · ${activeMetric.label}`,
    pngSubtitle: () => `${rankYear()} · ${activeMetric.unit}`,
    pngSource: () => creditText([activeMetric]),
    pngLegend: () => level.groups.map((r, i) => ({ color: level.groupColors[i], text: r }))
  });
  st.el.querySelector(".dst-log").addEventListener("click", () => {
    st.useLog = !(st.view && st.view.isLog);
    renderDist(st);
  });
  st.el.querySelector(".tool-play").addEventListener("click", togglePlay);
  requestAnimationFrame(() => renderDist(st));
  syncPlayButtons();
  return st;
}

function renderDist(st) {
  if (!st.el.isConnected) return;
  const box = st.chartBox;
  box.querySelectorAll("svg").forEach(n => n.remove());
  toolHover(st, null);
  const m = activeMetric;
  st.nameEl.textContent = `Distribution · ${m.tab}`;
  showSources(st.sourceEl, [m]);
  st.el.querySelector(".dst-metric").textContent = m.unitShort;

  const ex = seriesExtent(m.dataKey);
  const isLog = (st.useLog !== null ? st.useLog : m.color.type === "log") && ex.loPos !== null;
  const logBtn = st.el.querySelector(".dst-log");
  logBtn.classList.toggle("active", isLog);
  logBtn.disabled = ex.loPos === null;

  const plot = drawDistPlot(m, isLog, ...chartRoom(st, 500, 300));
  box.append(plot.svg);
  st.view = plot;
  st.namePlaces = new Map();
  updateDist(st, 0);
}

// The empty chart: axes, regions and layers for what changes with the year. Also used by the video
function drawDistPlot(m, isLog, boxW, boxH) {
  const ex = seriesExtent(m.dataKey);
  const margin = { top: 14, right: 18, bottom: 26, left: 132 };
  const innerW = Math.max(140, boxW - margin.left - margin.right);
  const innerH = Math.max(80, boxH - margin.top - margin.bottom);

  const xScale = isLog
    ? d3.scaleLog().domain([ex.loPos / 1.15, Math.max(ex.hiPos * 1.15, ex.loPos * 4)]).range([0, innerW]).clamp(true)
    : d3.scaleLinear().domain(ex.lo === ex.hi ? [ex.lo - 1, ex.hi + 1] : [ex.lo, ex.hi]).range([0, innerW]).nice().clamp(true);
  const yScale = d3.scalePoint().domain(level.groups.map((_, i) => i)).range([0, innerH]).padding(0.6);
  const rScale = d3.scaleSqrt().domain([0, level.sizeMax]).range([2.6, 8]);

  const svgSel = d3.create("svg").attr("viewBox", `0 0 ${boxW} ${boxH}`).attr("width", boxW).attr("height", boxH);
  const g = svgSel.append("g").attr("transform", `translate(${margin.left},${margin.top})`);

  g.append("rect").attr("width", innerW).attr("height", innerH).attr("fill", "var(--plot-bg)").attr("stroke", "var(--plot-stroke)");
  const ticks = yTicksFor(xScale, isLog);
  g.selectAll(null).data(ticks).enter().append("line")
    .attr("x1", d => xScale(d)).attr("x2", d => xScale(d)).attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--grid-major)").attr("stroke-dasharray", "3,2");
  g.selectAll(null).data(ticks).enter().append("text")
    .attr("x", d => xScale(d)).attr("y", innerH + 15).attr("text-anchor", "middle")
    .attr("font-size", "9.5px").attr("fill", "var(--muted)").text(d => m.fmtAxis(d));

  level.groups.forEach((name, i) => {
    const y = yScale(i);
    g.append("line").attr("x1", 0).attr("x2", innerW).attr("y1", y).attr("y2", y)
      .attr("stroke", "var(--grid-minor)").attr("stroke-width", 1);
    g.append("text").attr("x", -8).attr("y", y + 3.5).attr("text-anchor", "end")
      .attr("font-size", "9.5px").attr("fill", "var(--ink)").text(shorten(name, 20));
  });

  const watermark = g.append("text")
    .attr("x", innerW - 6).attr("y", innerH - 8).attr("text-anchor", "end")
    .attr("font-size", `${Math.round(Math.min(54, innerH * 0.22))}px`).attr("font-weight", "800")
    .attr("fill", "var(--ink)").attr("opacity", 0.08).attr("pointer-events", "none");

  return {
    svg: svgSel.node(), m, isLog, xScale, yScale, rScale, margin, innerW, innerH, watermark,
    globalMedG: g.append("g"),
    mediansG: g.append("g"),
    dotsG: g.append("g"),
    labelsG: g.append("g").attr("pointer-events", "none")
  };
}

// The places of a year (null: the latest value of each), with the medians of all and of every region
function distRows(m, isLog, year) {
  const rows = [];
  store.get(m.dataKey).forEach((_, iso3) => {
    if (!level.groupOf.has(iso3)) return;
    const pt = pointAtKey(m.dataKey, iso3, year);
    if (!pt || (isLog && pt.value <= 0)) return;
    const pop = pointAtKey(level.sizeKey, iso3, year);
    rows.push({ iso3, value: pt.value, year: pt.year, region: level.groupOf.get(iso3), pop: pop ? pop.value : 2e5 });
  });
  return rows;
}
const distMedians = rows => Array.from(d3.rollup(rows, list => d3.median(list, d => d.value), d => d.region), ([region, median]) => ({ region, median }));

// Dots of similar value beside each other; always the same height for the same place
function distJitter(iso3) {
  let h = 0;
  for (let i = 0; i < iso3.length; i++) h = (h * 31 + iso3.charCodeAt(i)) % 1000;
  return ((h / 1000) - 0.5) * 14;
}

function updateDist(st, duration) {
  const v = st.view;
  if (!v || !st.el.isConnected) return;
  const m = v.m;
  const year = rankYear();
  v.watermark.text(year);
  const rows = distRows(m, v.isLog, viewYear === null ? null : year);
  st.lastRows = rows;
  st.el.querySelector(".dst-count").textContent = `${rows.length} ${level.many}`;

  const ease = playTimer ? d3.easeLinear : d3.easeCubicOut;
  const selected = windowCountryColors();

  // Global median line
  const globalMed = rows.length ? d3.median(rows, d => d.value) : null;
  const gMed = v.globalMedG.selectAll("g.gmed").data(globalMed !== null ? [globalMed] : []);
  gMed.exit().remove();
  const gEnter = gMed.enter().append("g").attr("class", "gmed");
  gEnter.append("line").attr("y1", 0).attr("y2", v.innerH).attr("stroke", "var(--ink)").attr("stroke-dasharray", "4,3").attr("opacity", 0.55);
  gEnter.append("text").attr("y", -3).attr("text-anchor", "middle").attr("font-size", "8.5px").attr("font-weight", "700").attr("fill", "var(--ink)");
  const gAll = gEnter.merge(gMed);
  gAll.select("line").transition().duration(duration).ease(ease).attr("x1", d => v.xScale(d)).attr("x2", d => v.xScale(d));
  gAll.select("text").text(d => `med ${m.fmtShort(d)}`).transition().duration(duration).ease(ease).attr("x", d => Math.max(22, Math.min(v.innerW - 22, v.xScale(d))));

  // Group medians
  const meds = v.mediansG.selectAll("line.rmed").data(distMedians(rows), d => d.region);
  meds.exit().remove();
  meds.enter().append("line").attr("class", "rmed").attr("stroke", "var(--ink)").attr("stroke-width", 2.2)
    .attr("y1", d => v.yScale(d.region) - 11).attr("y2", d => v.yScale(d.region) + 11)
    .attr("x1", d => v.xScale(d.median)).attr("x2", d => v.xScale(d.median))
    .merge(meds).transition().duration(duration).ease(ease)
    .attr("x1", d => v.xScale(d.median)).attr("x2", d => v.xScale(d.median));

  const dots = v.dotsG.selectAll("circle").data(rows, d => d.iso3);
  dots.exit().transition().duration(duration).attr("r", 0).remove();
  const enter = dots.enter().append("circle")
    .attr("cx", d => v.xScale(d.value)).attr("cy", d => v.yScale(d.region) + distJitter(d.iso3))
    .attr("r", 0).attr("fill", d => level.groupColors[d.region]).style("cursor", "pointer")
    .on("pointerenter", (event, d) => {
      if (phone.on) return;
      const [px, py] = d3.pointer(event, st.chartBox);
      toolHover(st, `<div><b>${countryNames.get(d.iso3) || d.iso3}</b> · ${d.year}</div><div class="ht-row">${m.tab}<b>${m.fmt(d.value)}</b></div>`, px, py);
    })
    .on("pointerleave", () => toolHover(st, null))
    .on("click", (event, d) => {
      focusCountry(d.iso3);
      if (event.shiftKey) addToFrontWindow(d.iso3);
      else openCountryWindow(d.iso3);
    });
  enter.merge(dots).order()
    .attr("stroke", d => (selected.has(d.iso3) ? "var(--ink)" : "#2a2f36"))
    .attr("stroke-width", d => (selected.has(d.iso3) ? 2.2 : 0.6))
    .attr("opacity", d => (selected.has(d.iso3) ? 1 : 0.68))
    .transition().duration(duration).ease(ease)
    .attr("cx", d => v.xScale(d.value))
    .attr("cy", d => v.yScale(d.region) + distJitter(d.iso3))
    .attr("r", d => (selected.has(d.iso3) ? Math.max(4.5, v.rScale(d.pop)) : v.rScale(d.pop)));

  // Names of the places open in windows, beside their dot where they cover no other name
  const named = rows.filter(d => selected.has(d.iso3)).map(d => ({
    id: d.iso3, text: shortName(d.iso3, 16), must: true, x: v.xScale(d.value), y: v.yScale(d.region) + distJitter(d.iso3), r: Math.max(4.5, v.rScale(d.pop))
  }));
  const places = st.namePlaces = placeNames(named, v, st.namePlaces);
  const lines = v.labelsG.selectAll("path").data(named.filter(d => places.get(d.id).line), d => d.id);
  const lineOf = d => {
    const [x0, y0, x1, y1] = places.get(d.id).line;
    return `M${d.x + x0},${d.y + y0}L${d.x + x1},${d.y + y1}`;
  };
  lines.exit().remove();
  lines.enter().append("path").attr("d", lineOf).merge(lines).attr("stroke", d => selected.get(d.id))
    .transition().duration(duration).ease(ease).attr("d", lineOf);
  const labs = v.labelsG.selectAll("text").data(named, d => d.id);
  const [nameX, nameY] = ["x", "y"].map(axis => d => d[axis] + places.get(d.id)[axis]);
  labs.exit().remove();
  labs.enter().append("text").attr("font-size", "10px").attr("font-weight", "800")
    .attr("stroke", "var(--plot-bg)").attr("stroke-width", 3).attr("paint-order", "stroke")
    .attr("x", nameX).attr("y", nameY)
    .merge(labs).attr("fill", d => selected.get(d.id))
    .text(d => d.text)
    .transition().duration(duration).ease(ease)
    .attr("x", nameX).attr("y", nameY);
}

function distCsv(st) {
  const m = activeMetric;
  const year = rankYear();
  const header = [level.codeHeader, level.one, level.isRegions ? "country" : "region", "year", `${m.label} (${m.unit})`];
  const lines = (st.lastRows || []).map(r => [r.iso3, countryNames.get(r.iso3) || r.iso3, level.isRegions ? level.parentName(r.iso3) : level.groups[r.region], r.year, r.value]);
  return { header, lines, name: `distribution-${m.key}-${year}` };
}
