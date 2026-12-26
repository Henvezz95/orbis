// =====================  BUBBLE CHART  =====================
function openBubbleChart(opts = {}) {
  const width = Math.min(560, (stageEl.clientWidth || 600) - 16);
  const chartH = Math.min(360, Math.max(220, (stageEl.clientHeight || 700) - 260));
  const st = createToolWindow("bubble", {
    badge: "BUB",
    width,
    chartH,
    pos: opts.pos || centredPos(width, chartH + 140),
    controlsHTML: `
      <label class="tc-label">Y <select class="tc-select bx-y"></select></label>
      <button class="tool-toggle bx-ylog" title="Logarithmic Y axis">log</button>
      <button class="tool-toggle bx-swap" title="Swap X and Y axes">&#8644;</button>
      <label class="tc-label">X <select class="tc-select bx-x"></select></label>
      <button class="tool-toggle bx-xlog" title="Logarithmic X axis">log</button>
      <button class="tool-toggle bx-trend" title="Trend line and correlation across the ${level.many} shown. Correlation is not causation.">trend</button>
      <button class="tool-toggle bx-weighted" title="Weight each ${level.one} by population in the trend line">wtd</button>
      <span class="bx-measure"><span class="measure-label">GDP</span><span class="measure-group"></span></span>
      <button class="tool-play" title="Play the timeline">&#9654; Play</button>`,
    legendHTML: `<div class="bx-stats"></div><div class="region-key"></div>`,
    footerHTML: `<span class="foot-left">Bubble size = population · click a bubble to open its chart</span><span class="delta-pill bx-year"></span>`
  });
  Object.assign(st, {
    yKey: opts.yKey || level.bubble.yKey,
    xKey: opts.xKey || level.bubble.xKey,
    xLog: opts.xLog !== undefined ? opts.xLog : level.bubble.xLog,
    yLog: opts.yLog !== undefined ? opts.yLog : level.bubble.yLog,
    trend: opts.trend !== undefined ? opts.trend : true,
    weighted: !!opts.weighted,
    regionFocus: null,
    draw: renderBubble,
    render: () => renderBubble(st),
    onYear: () => updateBubbles(st, playTimer ? 300 : 450),
    onMetric: () => renderBubble(st),
    onSelection: () => updateBubbles(st, 0),
    csv: () => bubbleCsv(st),
    pngTitle: () => [st.yKey, st.xKey].map(key => METRIC_BY_KEY.get(key).label).join(" vs "),
    pngSubtitle: () => `${bubbleYear(st)} · bubble size = population · colors = ${level.groupNote}${st.trend && st.fit ? ` · R² ${st.fit.r2.toFixed(2)}, n = ${st.fit.n}${st.weighted ? ", weighted by population" : ""}` : ""}`,
    pngSource: () => creditText(bubbleMetrics(st)),
    pngLegend: () => level.groups.map((r, i) => ({ color: level.groupColors[i], text: r }))
  });

  st.measureBtns = buildMeasureGroup(st.el.querySelector(".bx-measure .measure-group"));
  const ySel = st.el.querySelector(".bx-y");
  const xSel = st.el.querySelector(".bx-x");
  const setAxis = (axis, key) => {
    st[`${axis}Key`] = key;
    st[`${axis}Log`] = METRIC_BY_KEY.get(key).color.type === "log";
    renderBubble(st);
  };
  [["y", ySel], ["x", xSel]].forEach(([axis, select]) => select.addEventListener("change", () => {
    if (select.value !== MORE_INDICATORS) {
      setAxis(axis, select.value);
      return;
    }
    select.value = st[`${axis}Key`];
    openIndicatorList({
      title: `Choose the ${axis.toUpperCase()} axis`,
      choose: async key => {
        const metric = await loadWithNotice(key);
        if (metric && st.el.isConnected) setAxis(axis, metric.key);
      }
    });
  }));
  st.el.querySelector(".bx-swap").addEventListener("click", () => {
    [st.xKey, st.yKey] = [st.yKey, st.xKey];
    [st.xLog, st.yLog] = [st.yLog, st.xLog];
    renderBubble(st);
  });
  st.el.querySelector(".bx-xlog").addEventListener("click", () => { st.xLog = !st.xLog; renderBubble(st); });
  st.el.querySelector(".bx-ylog").addEventListener("click", () => { st.yLog = !st.yLog; renderBubble(st); });
  st.el.querySelector(".bx-trend").addEventListener("click", () => { st.trend = !st.trend; updateBubbles(st, 0); });
  st.el.querySelector(".bx-weighted").addEventListener("click", () => { st.weighted = !st.weighted; updateBubbles(st, 0); });
  st.el.querySelector(".tool-play").addEventListener("click", togglePlay);

  const key = st.el.querySelector(".region-key");
  level.groups.forEach((r, i) => {
    const b = document.createElement("button");
    b.className = "rk-item";
    b.innerHTML = `<i style="background:${level.groupColors[i]}"></i>${r}`;
    b.title = "Click to highlight this region (click again to show all)";
    b.addEventListener("click", () => {
      st.regionFocus = st.regionFocus === i ? null : i;
      key.querySelectorAll(".rk-item").forEach((el, j) => el.classList.toggle("dim", st.regionFocus !== null && st.regionFocus !== j));
      updateBubbles(st, 0);
    });
    key.appendChild(b);
  });

  requestAnimationFrame(() => renderBubble(st));
  syncPlayButtons();
  return st;
}

// Everything the chart shows: both axes, and population as the bubble size
const bubbleMetrics = st => [st.yKey, st.xKey, level.sizeKey].map(key => METRIC_BY_KEY.get(key)).filter(Boolean);

function bubbleYear(st) {
  if (viewYear !== null) return viewYear;
  const mX = METRIC_BY_KEY.get(st.xKey);
  const mY = METRIC_BY_KEY.get(st.yKey);
  return Math.min(yearRange.get(mX.dataKey)[1], yearRange.get(mY.dataKey)[1]);
}

// Axis title that fits: drop the unit first, then shorten the name (6.1 px per monospace character)
function axisTitle(m, isLog, space, before, after) {
  const maxChars = Math.floor(space / 6.1);
  const end = `${isLog ? " · log" : ""}${after}`;
  const full = `${before}${m.label} (${m.unitShort})${end}`;
  return full.length <= maxChars ? full : `${before}${shorten(m.label, maxChars - before.length - end.length)}${end}`;
}

function renderBubble(st) {
  if (!st.el.isConnected) return;
  const box = st.chartBox;
  box.querySelectorAll("svg").forEach(n => n.remove());
  toolHover(st, null);
  const mX = METRIC_BY_KEY.get(st.xKey);
  const mY = METRIC_BY_KEY.get(st.yKey);
  st.nameEl.textContent = `${mY.tab} vs ${mX.tab}`;
  showSources(st.sourceEl, bubbleMetrics(st));
  st.nameEl.title = `${mY.label} (${mY.unit}) vs ${mX.label} (${mX.unit})`;
  st.el.querySelector(".bx-y").innerHTML = metricOptionsHTML(st.yKey);
  st.el.querySelector(".bx-x").innerHTML = metricOptionsHTML(st.xKey);
  st.el.querySelector(".bx-measure").style.display = (mX.variants || mY.variants) ? "inline-flex" : "none";

  st.namePlaces = new Map();
  st.view = drawBubblePlot(st, ...chartRoom(st, 520, 340));
  box.append(st.view.svg);
  ["x", "y"].forEach(axis => {
    const button = st.el.querySelector(`.bx-${axis}log`);
    button.classList.toggle("active", st.view[`${axis}Log`]);
    button.disabled = seriesExtent((axis === "x" ? mX : mY).dataKey).loPos === null;
  });
  updateBubbles(st, 0);
}

// The axes, and empty groups for the rest; also the background of a video (20_video_scenes.js)
function drawBubblePlot(st, boxW, boxH) {
  const mX = METRIC_BY_KEY.get(st.xKey);
  const mY = METRIC_BY_KEY.get(st.yKey);
  const exX = seriesExtent(mX.dataKey);
  const exY = seriesExtent(mY.dataKey);
  const xLog = st.xLog && exX.loPos !== null;
  const yLog = st.yLog && exY.loPos !== null;
  const margin = { top: 12, right: 16, bottom: 36, left: 52 };
  const innerW = Math.max(160, boxW - margin.left - margin.right);
  const innerH = Math.max(70, boxH - margin.top - margin.bottom);

  const mkScale = (ex, log, range) => (log
    ? d3.scaleLog().domain([ex.loPos / 1.15, Math.max(ex.hiPos * 1.15, ex.loPos * 4)]).range(range).clamp(true)
    : d3.scaleLinear().domain(ex.lo === ex.hi ? [ex.lo - 1, ex.hi + 1] : [ex.lo, ex.hi]).range(range).nice().clamp(true));
  const xScale = mkScale(exX, xLog, [0, innerW]);
  const yScale = mkScale(exY, yLog, [innerH, 0]);
  const rMax = Math.max(14, Math.min(innerW, innerH) * 0.085);
  const rScale = d3.scaleSqrt().domain([0, level.sizeMax]).range([0, rMax]);

  const svgSel = d3.create("svg")
    .attr("viewBox", `0 0 ${boxW} ${boxH}`)
    .attr("width", boxW)
    .attr("height", boxH);
  const uid = `bub${++chartUid}`;
  svgSel.append("defs").append("clipPath").attr("id", `${uid}-plot`)
    .append("rect").attr("x", -2).attr("y", -2).attr("width", innerW + 4).attr("height", innerH + 4);
  const g = svgSel.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
  g.append("rect").attr("width", innerW).attr("height", innerH)
    .attr("fill", "var(--plot-bg)").attr("stroke", "var(--plot-stroke)");

  const watermark = g.append("text")
    .attr("x", innerW / 2).attr("y", innerH / 2)
    .attr("text-anchor", "middle").attr("dominant-baseline", "central")
    .attr("font-size", `${Math.round(Math.min(innerH * 0.42, innerW * 0.26))}px`)
    .attr("font-weight", "800")
    .attr("fill", "var(--ink)").attr("opacity", 0.07)
    .attr("pointer-events", "none");

  const xTicks = yTicksFor(xScale, xLog);
  const yTicks = yTicksFor(yScale, yLog);
  g.selectAll(null).data(xTicks).enter().append("line")
    .attr("x1", d => xScale(d)).attr("x2", d => xScale(d)).attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--grid)").attr("stroke-dasharray", "3,2");
  g.selectAll(null).data(yTicks).enter().append("line")
    .attr("x1", 0).attr("x2", innerW).attr("y1", d => yScale(d)).attr("y2", d => yScale(d))
    .attr("stroke", "var(--grid)").attr("stroke-dasharray", "3,2");
  g.selectAll(null).data(xTicks).enter().append("text")
    .attr("x", d => xScale(d)).attr("y", innerH + 13).attr("text-anchor", "middle")
    .attr("font-size", "9.5px").attr("fill", "var(--muted)").text(d => mX.fmtAxis(d));
  g.selectAll(null).data(yTicks).enter().append("text")
    .attr("x", -6).attr("y", d => yScale(d) + 3).attr("text-anchor", "end")
    .attr("font-size", "9.5px").attr("fill", "var(--muted)").text(d => mY.fmtAxis(d));
  g.append("text")
    .attr("x", innerW).attr("y", innerH + 29).attr("text-anchor", "end")
    .attr("font-size", "10px").attr("font-weight", "700").attr("fill", "var(--ink)")
    .text(axisTitle(mX, xLog, innerW, "", " →"));
  g.append("text")
    .attr("transform", `translate(${-40},0) rotate(-90)`)
    .attr("text-anchor", "end")
    .attr("font-size", "10px").attr("font-weight", "700").attr("fill", "var(--ink)")
    .text(axisTitle(mY, yLog, innerH, "↑ ", ""));
  (mY.refLines || []).forEach(ref => {
    const d = yScale.domain();
    if (ref.value < Math.min(...d) || ref.value > Math.max(...d)) return;
    g.append("line").attr("x1", 0).attr("x2", innerW).attr("y1", yScale(ref.value)).attr("y2", yScale(ref.value))
      .attr("stroke", "var(--ink)").attr("stroke-dasharray", "4,3").attr("opacity", 0.55);
    g.append("text").attr("x", 4).attr("y", yScale(ref.value) - 3)
      .attr("font-size", "9px").attr("font-weight", "700").attr("fill", "var(--ink)").attr("opacity", 0.7).text(ref.label);
  });
  g.append("line").attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", innerH).attr("stroke", "var(--ink)").attr("stroke-width", 1.3);
  g.append("line").attr("x1", 0).attr("x2", innerW).attr("y1", innerH).attr("y2", innerH).attr("stroke", "var(--ink)").attr("stroke-width", 1.3);

  const plot = g.append("g").attr("clip-path", `url(#${uid}-plot)`);
  return {
    svg: svgSel.node(), mX, mY, xLog, yLog, xScale, yScale, rScale, innerW, innerH, margin, watermark,
    trendLine: plot.append("path").attr("class", "trend-line").attr("fill", "none")
      .attr("stroke", "var(--ink)").attr("stroke-width", 1.6).attr("stroke-dasharray", "6,4").attr("opacity", 0.7),
    trailsG: plot.append("g"),
    bubblesG: plot.append("g"),
    labelsG: plot.append("g").attr("pointer-events", "none")
  };
}

// The places with both values in a year (or up to CARRY_YEARS before it), the largest first
function bubbleRows(v, year) {
  const rows = [];
  store.get(v.mX.dataKey).forEach((_, iso3) => {
    if (!level.groupOf.has(iso3)) return;
    const px = pointAtKey(v.mX.dataKey, iso3, year);
    const py = pointAtKey(v.mY.dataKey, iso3, year);
    if (!px || !py) return;
    if ((v.xLog && px.value <= 0) || (v.yLog && py.value <= 0)) return;
    const pop = pointAtKey(level.sizeKey, iso3, year);
    rows.push({ iso3, x: px.value, y: py.value, pop: pop ? pop.value : 2e5, region: level.groupOf.get(iso3) });
  });
  return rows.sort((a, b) => b.pop - a.pop); // big bubbles first, small ones on top
}

function updateBubbles(st, duration) {
  const v = st.view;
  if (!v || !st.el.isConnected) return;
  const year = bubbleYear(st);
  v.watermark.text(year);
  st.el.querySelector(".bx-year").textContent = viewYear === null ? `${year} (latest)` : String(year);

  const rows = bubbleRows(v, year);
  st.lastRows = rows;
  updateTrend(st, duration);
  const selected = windowCountryColors();
  const focusOpacity = d => (st.regionFocus === null || st.regionFocus === d.region ? 0.86 : 0.1);

  const sel = v.bubblesG.selectAll("circle").data(rows, d => d.iso3);
  sel.exit().transition().duration(duration).attr("r", 0).remove();
  const enter = sel.enter().append("circle")
    .attr("cx", d => v.xScale(d.x))
    .attr("cy", d => v.yScale(d.y))
    .attr("r", 0)
    .attr("fill", d => level.groupColors[d.region])
    .style("cursor", "pointer")
    .on("pointerenter", function (event, d) {
      if (phone.on) return; // phones pick the bubble nearest to the tap
      d3.select(this).attr("stroke-width", 2.2);
      const [px, py] = d3.pointer(event, st.chartBox);
      const cur = st.lastRows.find(r => r.iso3 === d.iso3) || d;
      if (!windowCountryColors().has(d.iso3)) {
        const pts = trailPoints(v, d.iso3).filter(p => p[2] <= bubbleYear(st));
        v.trailsG.selectAll("path.hover-trail").remove();
        if (pts.length > 1) {
          v.trailsG.append("path").attr("class", "hover-trail")
            .attr("fill", "none").attr("stroke", level.groupColors[d.region])
            .attr("stroke-width", 1.5).attr("stroke-dasharray", "3,2").attr("opacity", 0.75)
            .attr("d", `M${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}`);
        }
      }
      showBubbleInfo(st, cur, px, py, "click: chart · shift: compare");
    })
    .on("pointerleave", function (event, d) {
      if (phone.on) return;
      d3.select(this).attr("stroke-width", windowCountryColors().has(d.iso3) ? 2.2 : 0.7);
      v.trailsG.selectAll("path.hover-trail").remove();
      toolHover(st, null);
    })
    .on("click", (event, d) => {
      if (phone.on) return;
      focusCountry(d.iso3);
      if (event.shiftKey) addToFrontWindow(d.iso3);
      else openCountryWindow(d.iso3);
    });
  const all = enter.merge(sel).order();
  all.attr("stroke", d => (selected.has(d.iso3) ? "var(--ink)" : "#2a2f36"))
    .attr("stroke-width", d => (selected.has(d.iso3) ? 2.2 : 0.7))
    .attr("opacity", focusOpacity);
  all.transition().duration(duration).ease(playTimer ? d3.easeLinear : d3.easeCubicOut)
    .attr("cx", d => v.xScale(d.x))
    .attr("cy", d => v.yScale(d.y))
    .attr("r", d => Math.max(2, v.rScale(d.pop)));

  // Labels for countries open in windows (in their series color)
  const labelRows = rows.filter(d => selected.has(d.iso3));
  const places = st.namePlaces = placeNames(labelRows.map(d => bubbleWithName(v, d, true)), v, st.namePlaces);
  const nameX = d => v.xScale(d.x) + places.get(d.iso3).x;
  const nameY = d => v.yScale(d.y) + places.get(d.iso3).y;
  const lines = v.labelsG.selectAll("line").data(labelRows.filter(d => places.get(d.iso3).line), d => d.iso3);
  lines.exit().remove();
  const lineEnd = i => d => (i % 2 ? v.yScale(d.y) : v.xScale(d.x)) + places.get(d.iso3).line[i];
  const lineEnter = lines.enter().append("line").attr("stroke-width", 1);
  ["x1", "y1", "x2", "y2"].forEach((name, i) => lineEnter.attr(name, lineEnd(i)));
  const lineMove = lineEnter.merge(lines).attr("stroke", d => selected.get(d.iso3))
    .transition().duration(duration).ease(playTimer ? d3.easeLinear : d3.easeCubicOut);
  ["x1", "y1", "x2", "y2"].forEach((name, i) => lineMove.attr(name, lineEnd(i)));
  const lab = v.labelsG.selectAll("text").data(labelRows, d => d.iso3);
  lab.exit().remove();
  lab.enter().append("text")
    .attr("font-size", "10px").attr("font-weight", "800")
    .attr("stroke", "var(--plot-bg)").attr("stroke-width", 3).attr("paint-order", "stroke")
    .attr("x", nameX).attr("y", nameY)
    .merge(lab)
    .attr("fill", d => selected.get(d.iso3))
    .text(d => shortName(d.iso3, 16))
    .transition().duration(duration).ease(playTimer ? d3.easeLinear : d3.easeCubicOut)
    .attr("x", nameX)
    .attr("y", nameY);

  // Trails (Gapminder style) for countries open in windows: path up to the shown year
  const trails = labelRows.map(d => ({ iso3: d.iso3, color: selected.get(d.iso3), pts: trailPoints(v, d.iso3).filter(p => p[2] <= year) }));
  const tr = v.trailsG.selectAll("g.trail").data(trails, d => d.iso3);
  tr.exit().remove();
  const trEnter = tr.enter().append("g").attr("class", "trail");
  trEnter.append("path").attr("fill", "none").attr("stroke-width", 1.4).attr("opacity", 0.55);
  const trAll = trEnter.merge(tr);
  trAll.select("path")
    .attr("stroke", d => d.color)
    .attr("d", d => (d.pts.length > 1 ? `M${d.pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}` : null));
  trAll.each(function (d) {
    const dots = d3.select(this).selectAll("circle").data(d.pts.filter(p => p[2] % 5 === 0));
    dots.exit().remove();
    dots.enter().append("circle").attr("r", 1.7).merge(dots)
      .attr("cx", p => p[0]).attr("cy", p => p[1]).attr("fill", d.color).attr("opacity", 0.6);
  });
}

// ----- Names beside bubbles, also in videos (20_video_scenes.js) -----
const NAME_SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, -1], [-1, 1]]; // right, left, above, below, corners
const NAME_H = 11;
const nameWidth = text => text.length * 6.1; // 10 px monospace

const bubbleWithName = (v, d, must) => ({
  id: d.iso3, text: shortName(d.iso3, 16), must, x: v.xScale(d.x), y: v.yScale(d.y), r: Math.max(2, v.rScale(d.pop))
});

// Finds a place for each name where it covers no other name, the first ones first; further from the bubble, with a
// line to it, only if there is no room beside it. A name that "must" be there takes the best place even if none is
// free, the others are left out. "before" is the result for the previous year: a name changes side only if that is
// worth it. Returns id -> { side, x, y, line }: the start of the text and the ends of the line, as seen from the
// centre of the bubble.
function placeNames(bubbles, { innerW, innerH }, before = new Map()) {
  const plot = [0, 0, innerW, innerH];
  const shared = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const options = new Map(bubbles.map(d => {
    const w = nameWidth(d.text);
    const old = before.get(d.id);
    return [d.id, [0, 12, 24, 38].flatMap(far => NAME_SIDES.map(([sx, sy], i) => {
      const reach = (d.r + 3) * (sx && sy ? 0.75 : 1) + far;
      const left = d.x + (sx > 0 ? reach : sx < 0 ? -reach - w : -w / 2);
      const top = d.y + sy * (reach + (sx ? 0 : NAME_H / 2)) - NAME_H / 2;
      const box = [left, top, left + w, top + NAME_H];
      const touched = bubbles.filter(o => o !== d
        && Math.hypot(Math.max(left - o.x, 0, o.x - box[2]), Math.max(top - o.y, 0, o.y - box[3])) < o.r).length;
      const side = `${sx},${sy},${far}`;
      const cost = touched * 2 + (old && old.side !== side ? 3 : 0) + i * 0.2 + far * 0.2;
      return { box, side, far, sx, sy, cost, outside: 1 - shared(box, plot) / (w * NAME_H) };
    }))];
  }));
  const chosen = new Map();
  for (let round = 0; round < 3; round++) { // after the first round, a name can make room for a later one
    bubbles.forEach(d => {
      const others = Array.from(chosen).filter(([id]) => id !== d.id).map(([, o]) => o.box);
      const hidden = o => o.outside + d3.sum(others, box => shared(o.box, box)) / (nameWidth(d.text) * NAME_H);
      const best = d3.least(options.get(d.id), o => hidden(o) * 100 + o.cost);
      if (d.must || hidden(best) < 0.02) chosen.set(d.id, best);
      else chosen.delete(d.id);
    });
  }
  return new Map(bubbles.filter(d => chosen.has(d.id)).map(d => {
    const { box, side, far, sx, sy } = chosen.get(d.id);
    const [x, y] = [box[0] - d.x, box[1] - d.y];
    const length = Math.hypot(sx, sy);
    const line = far ? [sx * d.r / length, sy * d.r / length, sx > 0 ? x - 1 : sx < 0 ? x + box[2] - box[0] + 1 : 0, y + (sx ? NAME_H / 2 : sy < 0 ? NAME_H : 0)] : null;
    return [d.id, { side, x, y: y + 9, line }];
  }));
}

// The way of a place through the chart: [x, y, year] for every year with both values
function trailPoints(v, iso3) {
  const [ex, ey] = [v.mX, v.mY].map(m => store.get(m.dataKey).get(iso3));
  if (!ex || !ey) return [];
  return ex.points.filter(p => ey.byYear.has(p.year) && !(v.xLog && p.value <= 0) && !(v.yLog && ey.byYear.get(p.year) <= 0))
    .map(p => [v.xScale(p.value), v.yScale(ey.byYear.get(p.year)), p.year]);
}

function showBubbleInfo(st, d, x, y, hint) {
  const v = st.view;
  toolHover(st,
    `<div><b>${countryNames.get(d.iso3) || d.iso3}</b>${level.isRegions ? `, ${level.parentName(d.iso3)}` : ""} · ${bubbleYear(st)}</div>` +
    `<div class="ht-row">${v.mY.tab}<b>${v.mY.fmt(d.y)}</b></div>` +
    `<div class="ht-row">${v.mX.tab}<b>${v.mX.fmt(d.x)}</b></div>` +
    `<div class="ht-row">Population<b>${fmtCompact(d.pop)}</b></div>` +
    `<div class="ht-event glob">${level.groups[d.region]} · ${hint}</div>`, x, y);
}

// Least-squares fit of y on x, unweighted by default or population-weighted when requested.
function linearFit(points, weights = null) {
  const n = points.length;
  if (n < MIN_TREND_COUNTRIES) return null;
  const w = weights || points.map(() => 1);
  const wSum = d3.sum(w);
  if (!(wSum > 0)) return null;
  const mx = d3.sum(points, (p, i) => w[i] * p[0]) / wSum;
  const my = d3.sum(points, (p, i) => w[i] * p[1]) / wSum;
  const sxx = d3.sum(points, (p, i) => w[i] * (p[0] - mx) ** 2);
  const syy = d3.sum(points, (p, i) => w[i] * (p[1] - my) ** 2);
  const sxy = d3.sum(points, (p, i) => w[i] * (p[0] - mx) * (p[1] - my));
  if (!(sxx > 0) || !(syy > 0)) return null;
  const slope = sxy / sxx;
  const r = sxy / Math.sqrt(sxx * syy);
  return { n, slope, intercept: my - slope * mx, r, r2: r * r };
}
const MIN_TREND_COUNTRIES = 8;

// Fitted on what is on screen: log axes use log values, and a highlighted region only its countries.
// "line" has the two ends in plot space: straight, because the fit uses the same values as the axes
function bubbleTrend(v, allRows, regionFocus, weighted = false) {
  const rows = allRows.filter(r => regionFocus === null || r.region === regionFocus);
  const tx = v.xLog ? Math.log10 : Number;
  const ty = v.yLog ? Math.log10 : Number;
  const weights = weighted ? rows.map(r => Math.max(0, r.pop || 0)) : null;
  const fit = linearFit(rows.map(r => [tx(r.x), ty(r.y)]), weights);
  if (!fit) return { rows, fit };
  const unclampedY = v.yScale.copy().clamp(false);
  const end = x => {
    const y = fit.intercept + fit.slope * tx(x);
    return [v.xScale(x), unclampedY(v.yLog ? 10 ** y : y)];
  };
  return { rows, fit, line: d3.extent(rows, r => r.x).map(end) };
}

function updateTrend(st, duration) {
  const v = st.view;
  const statsEl = st.el.querySelector(".bx-stats");
  st.el.querySelector(".bx-trend").classList.toggle("active", st.trend);
  const wtdBtn = st.el.querySelector(".bx-weighted");
  if (wtdBtn) {
    wtdBtn.style.display = st.trend ? "" : "none";
    wtdBtn.classList.toggle("active", !!st.weighted);
  }
  const { rows, fit, line } = st.trend ? bubbleTrend(v, st.lastRows, st.regionFocus, st.weighted) : { fit: null };
  st.fit = fit;
  v.trendLine.style("display", fit ? null : "none");
  statsEl.style.display = st.trend ? "" : "none";
  if (!st.trend) return;
  const where = st.regionFocus === null ? "" : ` · ${level.groups[st.regionFocus]}`;
  if (!fit) {
    statsEl.textContent = `Trend needs at least ${MIN_TREND_COUNTRIES} ${level.many} with different values (${rows.length} here)${where}`;
    return;
  }
  const strength = Math.abs(fit.r) >= 0.7 ? "strong" : Math.abs(fit.r) >= 0.4 ? "moderate" : Math.abs(fit.r) >= 0.2 ? "weak" : "little or no";
  const scales = [v.xLog && "X", v.yLog && "Y"].filter(Boolean).join(" and ");
  statsEl.innerHTML = `<b>R² ${fit.r2.toFixed(2)}</b> · r ${fit.r < 0 ? "−" : ""}${Math.abs(fit.r).toFixed(2)} · ${strength} ` +
    `correlation · ${fit.n} ${level.many}${st.weighted ? " · pop-weighted" : ""}${scales ? ` · log ${scales}` : ""}${where} · <i>not proof of cause</i>`;
  v.trendLine.transition().duration(duration).attr("d", `M${line[0]}L${line[1]}`);
}

function bubbleCsv(st) {
  const v = st.view;
  if (!v) return null;
  const year = bubbleYear(st);
  const header = [level.codeHeader, level.one, level.isRegions ? "country" : "region", "year", `${v.mY.label} (${v.mY.unit})`, `${v.mX.label} (${v.mX.unit})`, "population"];
  const lines = (st.lastRows || []).map(r => [r.iso3, countryNames.get(r.iso3) || r.iso3, level.isRegions ? level.parentName(r.iso3) : level.groups[r.region], year, r.y, r.x, Math.round(r.pop)]);
  return { header, lines, name: `bubbles-${v.mY.key}-vs-${v.mX.key}-${year}` };
}
