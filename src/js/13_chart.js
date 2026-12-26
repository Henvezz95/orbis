function buildYScale(m, mode, entry, innerH) {
  const modeDef = m.chartModes.find(d => d.id === mode) || m.chartModes[0];
  if (modeDef.domain) {
    return d3.scaleLinear().domain(modeDef.domain).range([innerH, 0]);
  }
  if (modeDef.id === "log") {
    const hi = entry.peak.value;
    const lo = entry.min.value > 0 ? entry.min.value : hi / 1000;
    const pad = Math.max(1.15, Math.pow(hi / lo, 0.08));
    return d3.scaleLog().domain([lo / pad, hi * pad]).range([innerH, 0]);
  }
  if (modeDef.id === "lin") {
    return d3.scaleLinear()
      .domain([Math.min(0, entry.min.value * 1.06), Math.max(0, entry.peak.value * 1.06)])
      .range([innerH, 0]).nice(5);
  }
  // "auto": fit the series (+ forced reference lines) with padding
  let lo = entry.min.value;
  let hi = entry.peak.value;
  (m.refLines || []).filter(r => r.forceVisible).forEach(r => {
    lo = Math.min(lo, r.value);
    hi = Math.max(hi, r.value);
  });
  const minSpan = m.minSpan || 0;
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const pad = (hi - lo) * 0.12;
  const floor = m.allowNegative ? -Infinity : 0;
  return d3.scaleLinear().domain([Math.max(floor, lo - pad), hi + pad]).range([innerH, 0]).nice(5);
}

function yTicksFor(yScale, isLog) {
  let ticks = yScale.ticks(5);
  if (isLog) {
    if (ticks.length > 6) ticks = ticks.filter(v => "125".includes(v.toExponential().charAt(0)));
    if (ticks.length > 6) ticks = ticks.filter(v => v.toExponential().charAt(0) === "1");
  }
  return ticks;
}

// Dashed bridges over missing years, so sparse survey data still reads as one series
function gapBridges(points, xScale, yScale) {
  return points.slice(1)
    .map((p, i) => [points[i], p])
    .filter(([a, b]) => b.year - a.year > 1 && a.value !== null && b.value !== null)
    .map(([a, b]) => `M${xScale(a.year)},${yScale(a.value)}L${xScale(b.year)},${yScale(b.value)}`)
    .join("");
}

// Insert null points across missing years so d3.line() shows real gaps
function withGaps(points) {
  const out = [];
  points.forEach((p, i) => {
    out.push(p);
    const next = points[i + 1];
    if (next && next.year - p.year > 1) out.push({ year: p.year + 1, value: null });
  });
  return out;
}

// Screen pixels per chart unit: phones draw the same chart slightly larger, so its text stays readable
const chartUnit = () => (phone.on ? 1.12 : 1);

// Width and height for the chart of a window: its box on the page or, in a picture, the size of that
const chartRoom = ({ size, chartBox }, w, h) => size || [(chartBox.clientWidth || w) / chartUnit(), (chartBox.clientHeight || h) / chartUnit()];

function renderChart(state, animate) {
  const box = state.chartBox;
  const m = state.metric;
  const mode = chartModeOf(state);
  const unit = chartUnit();
  const [boxW, boxH] = chartRoom(state, 332, 182); // measured before anything changes
  box.querySelectorAll("svg, .chart-empty").forEach(n => n.remove());
  const hoverTag = box.querySelector(".chart-hover-tag");
  hoverTag.style.display = "none";
  clearTimeout(state.hideTimer);
  state.chart = null;

  const multi = state.countries.length > 1;
  const isIdx = mode === "idx";
  const isShare = mode === "share";
  const seriesMap = store.get(m.dataKey);
  const worldSeries = seriesMap && seriesMap.get(WORLD);
  const transformPoint = (iso3, entry) => {
    if (isShare && worldSeries) {
      const pts = entry.points
        .filter(p => worldSeries.byYear.has(p.year) && worldSeries.byYear.get(p.year) > 0)
        .map(p => ({ year: p.year, value: (p.value / worldSeries.byYear.get(p.year)) * 100 }));
      return pts.length ? buildEntry(iso3, pts, entry.source) : null;
    }
    return entry;
  };
  const rawSeriesList = state.countries
    .map(iso3 => {
      const raw = store.get(m.dataKey) && store.get(m.dataKey).get(iso3);
      return raw ? { iso3, color: seriesColor(state, iso3), entry: transformPoint(iso3, raw) } : null;
    })
    .filter(s => s && s.entry);

  let baseYear = null;
  let seriesList = rawSeriesList;
  if (isIdx && rawSeriesList.length) {
    const posYears = rawSeriesList.map(s => new Set(s.entry.points.filter(p => p.value > 0).map(p => p.year)));
    if (viewYear !== null && posYears.every(set => set.has(viewYear))) {
      baseYear = viewYear;
    } else {
      const common = [...posYears[0]].filter(y => posYears.every(set => set.has(y))).sort((a, b) => a - b);
      baseYear = common.length ? common[0] : null;
    }
    seriesList = rawSeriesList.map(s => {
      const basePt = baseYear !== null && s.entry.byYear.has(baseYear) && s.entry.byYear.get(baseYear) > 0
        ? { year: baseYear, value: s.entry.byYear.get(baseYear) }
        : s.entry.points.find(p => p.value > 0);
      if (!basePt) return null;
      const pts = s.entry.points.map(p => ({ year: p.year, value: (p.value / basePt.value) * 100 }));
      return { ...s, baseYear: basePt.year, entry: buildEntry(s.iso3, pts, s.entry.source) };
    }).filter(Boolean);
  }

  if (!seriesList.length) {
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    empty.textContent = multi
      ? `No data for ${m.label} in these ${level.many}.`
      : GROUPS.has(state.countries[0])
        ? `${placeName(state.countries[0])}, ${m.label}: ${noGroupData(m, state.countries[0])}.`
        : `${placeName(state.countries[0])}: no data for ${m.label}.`;
    if (!multi && isLoadingMembers(m, state.countries[0])) empty.insertAdjacentHTML("beforeend", PROGRESS_BAR);
    box.appendChild(empty);
    return;
  }

  // Said on the chart and in exports, because the values are no longer in the unit of the indicator
  state.scaleNote = isShare ? { short: "% of the world total", long: `% of the world total (${m.unitShort})` }
    : isIdx ? { short: baseYear !== null ? `base ${baseYear} = 100` : "first year of each = 100",
      long: `index, ${baseYear !== null ? baseYear : "first year of each"} = 100 (${m.unitShort})` } : null;

  const fmtVal = isIdx ? (v => `${v.toFixed(0)} (${v >= 100 ? "+" : ""}${(v - 100).toFixed(0)}%)`)
    : isShare ? (v => `${v.toFixed(v < 1 ? 2 : 1)}%`) : m.fmt;
  const fmtValShort = isIdx ? (v => v.toFixed(0))
    : isShare ? (v => `${v.toFixed(v < 1 ? 2 : 1)}%`) : m.fmtShort;
  const fmtYAxis = isIdx ? (v => fmtWhole(v))
    : isShare ? (v => `${fmtTrim(+v.toPrecision(3))}%`) : m.fmtAxis;

  // Combined extent of all series drives the Y scale
  const extent = {
    min: { value: d3.min(seriesList, s => s.entry.min.value) },
    peak: { value: d3.max(seriesList, s => s.entry.peak.value) }
  };
  const world = m.worldLine && !isIdx && !isShare && !state.countries.includes(level.aggregate) ? store.get(m.dataKey).get(level.aggregate) : null;
  const showEndLabels = multi && seriesList.length <= 5 && boxW >= 290;
  const endLabel = s => shorten(placeCode(s.iso3), 12); // regions have no short code
  const endLabelW = showEndLabels ? 9 + 5.2 * d3.max(seriesList, s => endLabel(s).length) : 0; // 8.5 px monospace
  const margin = { top: 14, right: Math.max(16, endLabelW), bottom: 24, left: 42 };
  const innerW = Math.max(120, boxW - margin.left - margin.right);
  const innerH = Math.max(46, boxH - margin.top - margin.bottom);

  const [fullMin, fullMax] = yearRange.get(m.dataKey);
  const isZoomed = Array.isArray(state.xZoom) && state.xZoom[1] > state.xZoom[0];
  const xMin = isZoomed ? Math.max(fullMin, state.xZoom[0]) : fullMin;
  const xMax = isZoomed ? Math.min(fullMax, state.xZoom[1]) : fullMax;
  const xScale = d3.scaleLinear().domain([xMin, xMax]).range([0, innerW]);
  const scaleMode = (isIdx || isShare) ? "auto" : mode;
  const yScale = buildYScale(isIdx ? { ...m, refLines: [{ value: 100, forceVisible: true }] } : m, scaleMode, extent, innerH);
  const isLog = scaleMode === "log";
  const [yLo, yHi] = yScale.domain();


  const uid = `chart${++chartUid}`;
  const chartSvg = d3.select(box)
    .append("svg")
    .attr("viewBox", `0 0 ${boxW} ${boxH}`)
    .attr("width", boxW)
    .attr("height", boxH);

  const cdefs = chartSvg.append("defs");
  cdefs.append("clipPath").attr("id", `${uid}-plot`)
    .append("rect").attr("width", innerW).attr("height", innerH);
  const revealRect = cdefs.append("clipPath").attr("id", `${uid}-reveal`)
    .append("rect")
    .attr("x", -6).attr("y", -8)
    .attr("height", innerH + 16)
    .attr("width", animate ? 0 : innerW + 12);

  const g = chartSvg.append("g")
    .attr("transform", `translate(${margin.left},${margin.top})`);

  // Chart frame background
  g.append("rect")
    .attr("width", innerW)
    .attr("height", innerH)
    .attr("fill", "var(--plot-bg)")
    .attr("stroke", "var(--plot-stroke)")
    .attr("stroke-width", 1);

  // Event bands, centred on whole years: country events (single view) + global events
  const bandsG = g.append("g").attr("clip-path", `url(#${uid}-plot)`).attr("pointer-events", "none");
  const bandX = (start, end) => [xScale(Math.max(start - 0.5, xMin)), xScale(Math.min(end + 0.5, xMax))];
  if (eventsLocal && !multi) {
    const iso3 = state.countries[0];
    (localEventsByCountry.get(iso3) || []).filter(ev => concerns(ev, m.key)).forEach(ev => {
      if (ev.endYear < xMin || ev.start > xMax) return;
      const [x0, x1] = bandX(ev.start, ev.endYear);
      bandsG.append("rect")
        .attr("x", x0).attr("y", 0)
        .attr("width", Math.max(2, x1 - x0)).attr("height", innerH)
        .attr("fill", seriesColor(state, iso3)).attr("opacity", 0.08);
    });
  }
  if (eventsGlobal) {
    const written = []; // [from, to, row] of the names, which go up a row where the previous one is in the way
    GLOBAL_EVENTS.forEach(ev => {
      if (ev.end < xMin || ev.start > xMax) return;
      const [x0, x1] = bandX(ev.start, ev.end);
      bandsG.append("rect")
        .attr("x", x0).attr("y", 0)
        .attr("width", Math.max(2, x1 - x0)).attr("height", innerH)
        .attr("fill", "var(--ink)").attr("opacity", 0.075);
      const labelW = ev.short.length * 4.7; // ~7.5px monospace
      const nearEdge = x0 + 1.5 + labelW > innerW;
      const from = nearEdge ? x1 - 1.5 - labelW : x0 + 1.5;
      const row = d3.range(3).find(r => !written.some(([a, b, other]) => other === r && a < from + labelW + 2 && b > from - 2)) || 0;
      written.push([from, from + labelW, row]);
      bandsG.append("text")
        .attr("x", nearEdge ? x1 - 1.5 : x0 + 1.5).attr("y", innerH - 3 - 8 * row)
        .attr("text-anchor", nearEdge ? "end" : "start")
        .attr("font-size", "7.5px").attr("font-weight", "700")
        .attr("fill", "var(--soft-text)")
        .text(ev.short);
    });
  }

  // Vertical gridlines: closer together when zoomed in
  const span = xMax - xMin;
  const majorStep = span > 150 ? 50 : span > 80 ? 20 : span <= 15 ? 2 : 10;
  const minorStep = span > 80 ? majorStep / 2 : span <= 15 ? 1 : 5;
  const minorX = [];
  const majorX = [];
  for (let y = Math.ceil(xMin / minorStep) * minorStep; y <= xMax; y += minorStep) {
    (y % majorStep === 0 ? majorX : minorX).push(y);
  }

  g.selectAll(null).data(minorX).enter().append("line")
    .attr("x1", d => xScale(d)).attr("x2", d => xScale(d))
    .attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--grid-minor)").attr("stroke-width", 1);

  g.selectAll(null).data(majorX).enter().append("line")
    .attr("x1", d => xScale(d)).attr("x2", d => xScale(d))
    .attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--grid-major)").attr("stroke-width", 1).attr("stroke-dasharray", "3,2");

  // Horizontal gridlines + labels
  const yTicks = yTicksFor(yScale, isLog);
  g.selectAll(null).data(yTicks).enter().append("line")
    .attr("x1", 0).attr("x2", innerW)
    .attr("y1", d => yScale(d)).attr("y2", d => yScale(d))
    .attr("stroke", "var(--grid-major)").attr("stroke-width", 1).attr("stroke-dasharray", "3,2");

  g.selectAll(null).data(yTicks).enter().append("text")
    .attr("x", -6)
    .attr("y", d => yScale(d) + 3)
    .attr("text-anchor", "end")
    .attr("font-size", "9.5px")
    .attr("fill", "var(--muted)")
    .text(d => fmtYAxis(d));

  g.selectAll(null).data(majorX).enter().append("text")
    .attr("x", d => xScale(d))
    .attr("y", innerH + 14)
    .attr("text-anchor", "middle")
    .attr("font-size", "9.5px")
    .attr("fill", "var(--muted)")
    .text(d => (span > 80 || isZoomed ? String(d) : `'${String(d).slice(-2)}`));

  // Reference lines (replacement level, SDG target, HDI tiers, or index base 100)
  const refs = isIdx ? [{ value: 100, label: "100" }] : isShare ? [] : (m.refLines || []);
  refs.forEach(ref => {
    if (ref.value < yLo || ref.value > yHi) return;
    const yRef = yScale(ref.value);
    if (yRef < 10 || yRef > innerH - 3) return; // would collide with frame/axis
    g.append("line")
      .attr("x1", 0).attr("x2", innerW)
      .attr("y1", yRef).attr("y2", yRef)
      .attr("stroke", "var(--ink)").attr("stroke-width", 1.2)
      .attr("stroke-dasharray", "4,3").attr("opacity", 0.72);
    g.append("text")
      .attr("x", innerW - 3).attr("y", yRef - 3)
      .attr("text-anchor", "end")
      .attr("font-size", "9px").attr("font-weight", "700")
      .attr("fill", "var(--ink)").attr("opacity", 0.78)
      .text(ref.label);
  });

  // Zero and negative values have no place on a log axis: treat them as gaps there
  const drawable = points => (isLog ? points.map(p => (p.value > 0 ? p : { year: p.year, value: null })) : points);

  const lineGen = d3.line()
    .defined(d => d.value !== null)
    .x(d => xScale(d.year))
    .y(d => yScale(d.value));

  // World reference line (dashed grey), clipped to the plot area
  if (world) {
    g.append("g").attr("clip-path", `url(#${uid}-plot)`)
      .append("path")
      .datum(withGaps(drawable(world.points)))
      .attr("fill", "none")
      .attr("stroke", "var(--ref-line)")
      .attr("stroke-width", 1.3)
      .attr("stroke-dasharray", "5,3")
      .attr("opacity", 0.75)
      .attr("d", lineGen);
  }

  // Key for the World line, in the top margin (hidden when the year marker needs the space)
  const keyG = g.append("g").attr("pointer-events", "none");
  if (world) {
    keyG.append("line")
      .attr("x1", innerW - 70).attr("x2", innerW - 54)
      .attr("y1", -6).attr("y2", -6)
      .attr("stroke", "var(--ref-line)").attr("stroke-width", 1.3).attr("stroke-dasharray", "4,2");
    keyG.append("text")
      .attr("x", innerW).attr("y", -3)
      .attr("text-anchor", "end")
      .attr("font-size", "8.5px")
      .attr("fill", "var(--muted)")
      .text(m.worldLabel);
  }
  if (state.scaleNote) {
    keyG.append("text")
      .attr("x", innerW).attr("y", -3)
      .attr("text-anchor", "end")
      .attr("font-size", "8.5px")
      .attr("fill", "var(--muted)")
      .text(state.scaleNote.short);
  }

  // Country series, revealed left-to-right when animated
  const seriesG = g.append("g").attr("clip-path", `url(#${uid}-reveal)`);
  const plotG = seriesG.append("g").attr("clip-path", `url(#${uid}-plot)`);

  if (!multi) {
    const s = seriesList[0];
    const baseY = isLog ? innerH : yScale(Math.max(yLo, 0));
    plotG.append("path")
      .datum(withGaps(drawable(s.entry.points)))
      .attr("fill", s.color)
      .attr("fill-opacity", 0.08)
      .attr("d", d3.area().defined(d => d.value !== null)
        .x(d => xScale(d.year)).y0(baseY).y1(d => yScale(d.value)));
  }

  seriesList.forEach(s => {
    plotG.append("path")
      .attr("class", "series-gap")
      .attr("fill", "none")
      .attr("stroke", s.color)
      .attr("stroke-width", 1.2)
      .attr("stroke-dasharray", "2,3")
      .attr("opacity", 0.5)
      .attr("d", gapBridges(drawable(s.entry.points), xScale, yScale));

    plotG.append("path")
      .datum(withGaps(drawable(s.entry.points)))
      .attr("class", "series-line")
      .attr("data-iso", s.iso3)
      .attr("fill", "none")
      .attr("stroke", s.color)
      .attr("stroke-width", multi ? 2 : 2.3)
      .attr("stroke-linejoin", "round")
      .attr("stroke-linecap", "round")
      .attr("d", lineGen);

    if (isLog && s.entry.latest.value <= 0) return;
    seriesG.append("circle")
      .attr("class", "series-end")
      .attr("data-iso", s.iso3)
      .attr("cx", xScale(s.entry.latest.year))
      .attr("cy", yScale(s.entry.latest.value))
      .attr("r", 3.5)
      .attr("fill", s.color)
      .attr("stroke", "var(--plot-bg)")
      .attr("stroke-width", 1.2);
  });

  // Crisis markers: filled = matched to a listed event, hollow = unexplained anomaly
  if (eventsLocal) {
    const diamond = d3.symbol(d3.symbolDiamond, multi ? 30 : 42)();
    seriesList.forEach(s => {
      flagsFor(s.iso3, m.key).forEach(f => {
        const v = s.entry.byYear.get(f.year);
        if (v === undefined || (isLog && v <= 0)) return;
        if (v < yLo || v > yHi || f.year < xMin || f.year > xMax) return;
        seriesG.append("path")
          .attr("class", "series-flag")
          .attr("data-iso", s.iso3)
          .attr("transform", `translate(${xScale(f.year)},${yScale(v)})`)
          .attr("d", diamond)
          .attr("fill", f.explained ? s.color : "var(--plot-bg)")
          .attr("stroke", f.explained ? "var(--ink)" : s.color)
          .attr("stroke-width", 1.3);
      });
    });
  }

  if (animate) {
    revealRect.transition().duration(850).ease(d3.easeCubicOut).attr("width", innerW + 12);
  }

  // Direct end-of-line labels for comparisons (<= 5 series)
  if (showEndLabels) {
    const labels = seriesList.map(s => {
      const visible = s.entry.points.filter(p => p.year >= xMin && p.year <= xMax && (!isLog || p.value > 0));
      const last = visible[visible.length - 1];
      return last ? { iso3: s.iso3, color: s.color, text: endLabel(s), y: yScale(last.value) } : null;
    }).filter(Boolean).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) {
      if (labels[i].y - labels[i - 1].y < 11) labels[i].y = labels[i - 1].y + 11;
    }
    if (labels.length && labels[labels.length - 1].y > innerH - 3) {
      labels[labels.length - 1].y = innerH - 3;
      for (let i = labels.length - 2; i >= 0; i--) {
        if (labels[i + 1].y - labels[i].y < 11) labels[i].y = labels[i + 1].y - 11;
      }
    }
    labels.forEach(l => {
      g.append("text")
        .attr("class", "series-end")
        .attr("data-iso", l.iso3)
        .attr("x", innerW + 5)
        .attr("y", Math.max(7, Math.min(innerH - 2, l.y)) + 3)
        .attr("font-size", "8.5px")
        .attr("font-weight", "800")
        .attr("fill", l.color)
        .attr("pointer-events", "none")
        .text(l.text);
    });
  }

  // Axis borders (left + bottom crisp)
  g.append("line")
    .attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--ink)").attr("stroke-width", 1.3);
  g.append("line")
    .attr("x1", 0).attr("x2", innerW).attr("y1", innerH).attr("y2", innerH)
    .attr("stroke", "var(--ink)").attr("stroke-width", 1.3);

  // Brush selection rectangle & Reset zoom control
  const brushRect = g.append("rect")
    .attr("y", 0).attr("height", innerH)
    .attr("fill", "rgba(47, 128, 209, 0.16)")
    .attr("stroke", "#2f80d1").attr("stroke-width", 1)
    .style("display", "none").attr("pointer-events", "none");
  if (isZoomed) {
    g.append("text")
      .attr("x", 4).attr("y", -3)
      .attr("font-size", "8.5px").attr("font-weight", "700")
      .attr("fill", "#2f80d1").style("cursor", "pointer")
      .text("Reset zoom ×")
      .on("click", () => {
        state.xZoom = null;
        renderChart(state, false);
      });
  }

  // Selected-year marker (driven by the timeline)
  const markerG = g.append("g").style("display", "none").attr("pointer-events", "none");
  const markerLine = markerG.append("line")
    .attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--marker)").attr("stroke-width", 1.5).attr("opacity", 0.8);
  const markerText = markerG.append("text")
    .attr("y", -3)
    .attr("text-anchor", "middle")
    .attr("font-size", "9px").attr("font-weight", "700")
    .attr("fill", "var(--marker)");

  function setMarker(year) {
    if (year === null || year < xMin || year > xMax) {
      markerG.style("display", "none");
      keyG.style("display", null);
      return;
    }
    const x = xScale(year);
    markerG.style("display", null);
    markerLine.attr("x1", x).attr("x2", x);
    markerText.attr("x", Math.max(12, Math.min(innerW - 12, x))).text(year);
    keyG.style("display", x > innerW - 80 ? "none" : null);
  }
  setMarker(viewYear);

  // Echo of a year hovered in another window (synced crosshair)
  const syncG = g.append("g").style("display", "none").attr("pointer-events", "none");
  const syncLine = syncG.append("line").attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "#2f80d1").attr("stroke-width", 1.2).attr("stroke-dasharray", "3,2");
  const syncText = syncG.append("text").attr("y", -3).attr("text-anchor", "middle")
    .attr("font-size", "9px").attr("font-weight", "700").attr("fill", "#2f80d1");
  const syncDots = seriesList.map(s => syncG.append("circle").attr("r", 3)
    .attr("fill", s.color).attr("stroke", "var(--plot-bg)").attr("stroke-width", 1.2));
  function showSync(year) {
    if (year === null || year < xMin || year > xMax) {
      syncG.style("display", "none");
      return;
    }
    const x = xScale(year);
    syncG.style("display", null);
    syncLine.attr("x1", x).attr("x2", x);
    syncText.attr("x", Math.max(12, Math.min(innerW - 12, x))).text(year);
    seriesList.forEach((s, i) => {
      const v = s.entry.byYear.get(year);
      const ok = v !== undefined && (!isLog || v > 0);
      syncDots[i].style("display", ok ? null : "none");
      if (ok) syncDots[i].attr("cx", x).attr("cy", yScale(v));
    });
  }

  // Interactive hover crosshair layer
  const hoverG = g.append("g").style("display", "none").attr("pointer-events", "none");
  const vLine = hoverG.append("line")
    .attr("y1", 0).attr("y2", innerH)
    .attr("stroke", "var(--ink)").attr("stroke-width", 1).attr("stroke-dasharray", "2,2");
  const hLine = hoverG.append("line")
    .attr("x1", 0).attr("x2", innerW)
    .attr("stroke", "var(--ink)").attr("stroke-width", 0.9)
    .attr("stroke-dasharray", "2,2").attr("opacity", multi ? 0 : 0.55);
  const dots = seriesList.map(s => hoverG.append("circle")
    .attr("r", multi ? 3.6 : 4.5)
    .attr("fill", multi ? s.color : "var(--ink)")
    .attr("stroke", "var(--win-bg)")
    .attr("stroke-width", 1.6));

  const bisectYear = d3.bisector(d => d.year).center;
  let brushStartX = null;

  g.append("rect")
    .attr("width", innerW)
    .attr("height", innerH)
    .attr("fill", "transparent")
    .style("cursor", "crosshair")
    .on("dblclick", () => {
      if (state.xZoom) {
        state.xZoom = null;
        renderChart(state, false);
      }
    })
    .on("pointerdown.brush", event => {
      if (event.pointerType === "touch" || event.button !== 0) return;
      brushStartX = d3.pointer(event)[0];
    })
    .on("pointerup.brush pointercancel.brush", event => {
      if (brushStartX === null) return;
      const endX = Math.max(0, Math.min(innerW, d3.pointer(event)[0]));
      const dx = Math.abs(endX - brushStartX);
      const startX = brushStartX;
      brushStartX = null;
      brushRect.style("display", "none");
      if (dx > 12) {
        const y0 = Math.round(xScale.invert(Math.min(startX, endX)));
        const y1 = Math.round(xScale.invert(Math.max(startX, endX)));
        if (y1 - y0 >= 2) {
          state.xZoom = [Math.max(fullMin, y0), Math.min(fullMax, y1)];
          renderChart(state, false);
        }
      }
    })
    .on("pointerenter.show", () => {
      clearTimeout(state.hideTimer);
      hoverG.style("display", null);
      hoverTag.style.display = "block";
    })
    .on("pointerleave", (event) => {
      brushStartX = null;
      brushRect.style("display", "none");
      // After a touch the reading stays for a moment, once the finger is out of the way
      state.hideTimer = setTimeout(() => {
        hoverG.style("display", "none");
        hoverTag.style.display = "none";
        broadcastHoverYear(state, null);
      }, event.pointerType === "touch" ? 2200 : 0);
    })
    .on("pointerenter pointerdown pointermove", (event) => {
      const [mx] = d3.pointer(event);
      if (brushStartX !== null && Math.abs(mx - brushStartX) > 4) {
        const bx = Math.max(0, Math.min(innerW, Math.min(brushStartX, mx)));
        const bw = Math.min(innerW, Math.max(brushStartX, mx)) - bx;
        brushRect.attr("x", bx).attr("width", Math.max(0, bw)).style("display", null);
      }

      if (!multi) {
        const series = seriesList[0].entry.points;
        const idx = bisectYear(series, xScale.invert(mx));
        const pt = series[Math.max(0, Math.min(series.length - 1, idx))];
        const cx = xScale(pt.year);
        const cy = isLog && pt.value <= 0 ? innerH : yScale(pt.value);
        vLine.attr("x1", cx).attr("x2", cx);
        hLine.attr("y1", cy).attr("y2", cy);
        dots[0].attr("cx", cx).attr("cy", cy);

        let extra = "";
        if (!isIdx && !isShare && m.hoverExtra) {
          extra = m.hoverExtra(pt.value);
        } else if (world && world.byYear.has(pt.year)) {
          extra = ` · ${level.aggregateName} ${m.fmtShort(world.byYear.get(pt.year))}`;
        }
        const evLines = eventLinesAt(seriesList[0].iso3, m.key, pt.year);
        const globLines = eventsGlobal ? globalEventsAt(pt.year).map(ev => ev.name) : [];
        if (!evLines.length && !globLines.length) {
          hoverTag.classList.remove("multi");
          hoverTag.textContent = `${pt.year}: ${fmtVal(pt.value)}${extra}`;
          broadcastHoverYear(state, pt.year);
        } else {
          broadcastHoverYear(state, pt.year);
          hoverTag.classList.add("multi");
          hoverTag.innerHTML = `<div>${pt.year}: ${fmtVal(pt.value)}${extra}</div>` +
            globLines.map(t => `<div class="ht-event glob">&#9632; ${t}</div>`).join("") +
            evLines.map(t => `<div class="ht-event">&#9873; ${t}</div>`).join("");
        }
        const tagW = (hoverTag.offsetWidth || 140) / unit;
        const desiredLeft = margin.left + cx - tagW / 2;
        hoverTag.style.left = `${Math.max(margin.left + 2, Math.min(boxW - tagW - 8, desiredLeft)) * unit}px`;
        return;
      }

      // Comparison: all countries at the hovered year, sorted high -> low
      const year = Math.max(xMin, Math.min(xMax, Math.round(xScale.invert(mx))));
      broadcastHoverYear(state, year);
      const cx = xScale(year);
      vLine.attr("x1", cx).attr("x2", cx);
      const rows = [];
      seriesList.forEach((s, i) => {
        const v = s.entry.byYear.get(year);
        if (v === undefined) {
          dots[i].style("display", "none");
          return;
        }
        dots[i].style("display", null).attr("cx", cx).attr("cy", isLog && v <= 0 ? innerH : yScale(v));
        rows.push([s, v]);
      });
      rows.sort((a, b) => b[1] - a[1]);
      let html = `<div class="ht-year">${year}</div>`;
      html += rows.length
        ? rows.map(([s, v]) => `<div class="ht-row"><i style="background:${s.color}"></i>${placeCode(s.iso3)}<b>${fmtValShort(v)}</b></div>`).join("")
        : `<div class="ht-row">no data</div>`;
      if (world && world.byYear.has(year)) {
        html += `<div class="ht-row ht-world"><i></i>${level.aggregateName}<b>${m.fmtShort(world.byYear.get(year))}</b></div>`;
      }
      if (eventsGlobal) {
        globalEventsAt(year).forEach(ev => { html += `<div class="ht-event glob">&#9632; ${ev.name}</div>`; });
      }
      const cmpEvents = [];
      seriesList.forEach(s => eventLinesAt(s.iso3, m.key, year).forEach(t => cmpEvents.push(`${placeCode(s.iso3)}: ${t}`)));
      cmpEvents.slice(0, 6).forEach(t => { html += `<div class="ht-event">&#9873; ${t}</div>`; });
      if (cmpEvents.length > 6) html += `<div class="ht-event">+${cmpEvents.length - 6} more</div>`;
      hoverTag.classList.add("multi");
      hoverTag.innerHTML = html;
      const tagW = (hoverTag.offsetWidth || 110) / unit;
      const left = cx < innerW / 2 ? margin.left + cx + 12 : margin.left + cx - tagW - 12;
      hoverTag.style.left = `${Math.max(2, Math.min(boxW - tagW - 2, left)) * unit}px`;
    });

  state.chart = { setMarker, showSync };
  applyHighlight(state, false);
}

// Show the year hovered in one chart window in every other chart window
function broadcastHoverYear(source, year) {
  openWindows.forEach(st => {
    if (st !== source && st.chart && st.chart.showSync) st.chart.showSync(year);
  });
}
