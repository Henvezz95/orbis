function footerParts(m, entry) {
  if (m.footer === "peak") {
    const pct = ((entry.latest.value - entry.peak.value) / entry.peak.value) * 100;
    return {
      left: `Peak: <strong>${m.fmt(entry.peak.value)}</strong> (${entry.peak.year})`,
      right: `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% from peak`,
      short: `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`,
      dir: pct > 0 ? 1 : pct < 0 ? -1 : 0
    };
  }
  const f = entry.first;
  const l = entry.latest;
  let right;
  let dir;
  let cagrText = "";
  // A percentage change needs two positive values; otherwise show the difference
  if (m.color.type === "log" && f.value > 0 && l.value > 0) {
    const ratio = l.value / f.value;
    right = ratio >= 10
      ? `×${ratio.toFixed(ratio >= 100 ? 0 : 1)}`
      : `${ratio >= 1 ? "+" : ""}${((ratio - 1) * 100).toFixed(1)}%`;
    dir = ratio > 1 ? 1 : ratio < 1 ? -1 : 0;
    const years = l.year - f.year;
    if (years >= 5) {
      const cagr = (Math.pow(ratio, 1 / years) - 1) * 100;
      cagrText = `${cagr >= 0 ? "+" : ""}${cagr.toFixed(1)}%/yr`;
    }
  } else if (m.color.type === "log") {
    const d = l.value - f.value;
    right = `${d >= 0 ? "+" : "−"}${m.fmtShort(Math.abs(d))}`;
    dir = d > 0 ? 1 : d < 0 ? -1 : 0;
  } else {
    const digits = m.deltaDigits ?? 2;
    const d = +(l.value - f.value).toFixed(digits) || 0; // "|| 0" also turns -0 into 0
    right = `${d >= 0 ? "+" : ""}${Math.abs(d) >= 1e4 ? fmtCompact(d) : d.toFixed(digits)}${m.deltaUnit || ""}`;
    dir = d > 0 ? 1 : d < 0 ? -1 : 0;
  }
  return {
    left: `${f.year}: <strong>${m.fmtShort(f.value)}</strong> &rarr; ${l.year}: <strong>${m.fmtShort(l.value)}</strong>`,
    right: cagrText ? `${right} · ${cagrText}` : right,
    short: right,
    cagr: cagrText,
    dir
  };
}

function deltaClass(m, dir) {
  if (!m.goodDir || dir === 0) return "";
  const good = m.goodDir === "up" ? dir > 0 : dir < 0;
  return good ? "good" : "bad";
}

function showDirection(el, direction) {
  ["good", "bad"].forEach(name => el.classList.toggle(name, name === direction));
}

// Text-only refresh (cheap; used while the timeline plays)
function updatePopupValues(state) {
  const m = state.metric;
  const multi = state.countries.length > 1;
  setHtml(state.metricEl, `${escapeHtml(m.tab)} <i>${escapeHtml(m.unitShort)}</i>`);

  if (multi) {
    state.cmpTabs.forEach((b, key) => {
      const mm = METRIC_BY_KEY.get(key) || level.metrics.find(x => x.key === key);
      setText(b, mm.cmpShort || mm.short);
      b.title = `${mm.label} (${mm.unit})`;
      b.classList.toggle("active", key === m.key);
    });
    if (state.cmpHeadDelta) {
      setText(state.cmpHeadDelta, m.footer === "peak" ? "Δ PEAK" : "Δ START");
    }
    state.rowEls.forEach((row, iso3) => {
      const pt = pointAt(m, iso3, viewYear);
      row.querySelector(".vl").title = !pt && GROUPS.has(iso3) ? noGroupData(m, iso3) : "";
      setHtml(row.querySelector(".vl"), pt
        ? `${m.fmtShort(pt.value)}<em>'${String(pt.year).slice(-2)}</em>`
        : `<em>no data</em>`);
      const entry = store.get(m.dataKey).get(iso3);
      const dl = row.querySelector(".dl");
      if (entry) {
        const f = footerParts(m, entry);
        setText(dl, f.short);
        dl.title = m.footer === "peak"
          ? `Latest vs peak (${entry.peak.year})`
          : `Change ${entry.first.year} → ${entry.latest.year}${f.cagr ? ` (${f.cagr})` : ""}`;
        showDirection(dl, deltaClass(m, f.dir));
      } else {
        setText(dl, "");
        dl.title = "";
        showDirection(dl, "");
      }
    });
    setText(state.bigEl, m.tab);
    state.bigEl.title = m.label;
    state.bigEl.classList.add("as-label");
    setText(state.subEl, viewYear === null ? m.unitShort : `${m.unitShort} · ${viewYear}`);
    state.subEl.title = m.unit;
    setHtml(state.footLeftEl, "Drag a header onto this window to merge");
    setText(state.deltaEl, `${state.countries.length}/${MAX_COMPARE}`);
    showDirection(state.deltaEl, "");
    return;
  }

  const iso3 = state.countries[0];
  state.cells.forEach((cell, key) => {
    const mm = METRIC_BY_KEY.get(key);
    if (!mm) {
      const { short, label } = level.metrics.find(x => x.key === key);
      setText(cell.querySelector(".k"), short);
      setText(cell.querySelector(".v"), "···");
      cell.classList.add("na");
      cell.title = `${label}: click to download it`;
      return;
    }
    const pt = pointAt(mm, iso3, viewYear);
    setText(cell.querySelector(".k"), mm.variants
      ? `${mm.short}·${GDP_MEASURES.find(x => x.id === gdpMeasure).short}`
      : mm.short);
    setText(cell.querySelector(".v"), pt ? mm.fmtShort(pt.value) : "—");
    cell.classList.toggle("na", !pt);
    cell.title = `${mm.label} (${mm.unit})${pt ? ` · ${pt.year}` : " · no data"}`;
  });

  const pt = pointAt(m, iso3, viewYear);
  state.bigEl.classList.remove("as-label");
  state.bigEl.title = "";
  setText(state.bigEl, pt ? m.fmt(pt.value) : "N/A");
  setText(state.subEl, pt ? `${m.unitShort} · ${pt.year}` : `${m.unitShort} · no data`);
  state.subEl.title = m.unit;

  const entry = store.get(m.dataKey).get(iso3);
  if (entry) {
    const f = footerParts(m, entry);
    setHtml(state.footLeftEl, f.left);
    setText(state.deltaEl, f.right);
    showDirection(state.deltaEl, deltaClass(m, f.dir));
  } else {
    setHtml(state.footLeftEl, "No series");
    setText(state.deltaEl, "");
    showDirection(state.deltaEl, "");
  }
}

// Hovering a comparison row emphasises that country's line and arc
function applyHighlight(state, withArcs = true) {
  const hl = state.highlight;
  d3.select(state.chartBox).selectAll(".series-line, .series-end, .series-flag")
    .attr("opacity", function () {
      return !hl || this.getAttribute("data-iso") === hl ? 1 : 0.18;
    });
  if (hl) d3.select(state.chartBox).selectAll(".series-line").filter(function () {
    return this.getAttribute("data-iso") === hl;
  }).raise();
  state.rowEls.forEach((row, iso3) => row.classList.toggle("hl", iso3 === hl));
  if (withArcs) scheduleArcs();
}

function buildCompareList(state) {
  const list = state.cmpListEl;
  list.innerHTML = `
    <div class="cmp-row cmp-head">
      <span></span><span>${level.one.toUpperCase()}</span><span class="r">VALUE</span><span class="r dh">Δ</span><span></span>
    </div>`;
  state.cmpHeadDelta = list.querySelector(".dh");
  state.rowEls = new Map();
  state.countries.forEach(iso3 => {
    const row = document.createElement("div");
    row.className = "cmp-row";
    row.title = `Click to rotate the globe to ${GROUPS.has(iso3) ? "these countries" : `this ${level.one}`}`;
    row.innerHTML = `
      <span class="sw" style="background:${seriesColor(state, iso3)}"></span>
      <span class="nm" title="${placeDetail(iso3)}">${countryNames.get(iso3) || iso3}</span>
      <span class="vl"></span>
      <span class="dl"></span>
      <button class="rm" title="Remove from this chart" aria-label="Remove ${escapeHtml(placeName(iso3))}">×</button>`;
    row.addEventListener("mouseenter", () => {
      state.highlight = iso3;
      applyHighlight(state);
    });
    row.addEventListener("mouseleave", () => {
      state.highlight = null;
      applyHighlight(state);
    });
    row.addEventListener("click", e => {
      if (!e.target.closest(".rm")) focusCountry(iso3);
    });
    row.querySelector(".rm").addEventListener("click", e => {
      e.stopPropagation();
      removeWithUndo(state, iso3);
    });
    list.appendChild(row);
    state.rowEls.set(iso3, row);
  });
}

// One cell per starred indicator (single place) or one tab (comparison); click to chart it
function buildIndicatorCells(state) {
  const metrics = offeredMetrics(state.metric);
  const signature = metrics.map(({ key, isLoaded }) => key + (isLoaded ? "" : "?")).join(" ");
  if (state.cellSignature === signature) return;
  state.cellSignature = signature;
  const fill = (container, registry, className, content) => {
    container.innerHTML = "";
    registry.clear();
    metrics.forEach(({ m, key, isLoaded }) => {
      const button = makeEl("button", className);
      button.innerHTML = content;
      button.addEventListener("click", async () => {
        const metric = isLoaded ? m : await loadWithNotice(key);
        if (metric && state.metric !== metric && state.el.isConnected) setPopupMetric(state, metric, true);
        if (metric && !isLoaded) refreshStarred();
      });
      container.append(button);
      registry.set(key, button);
    });
  };
  fill(state.gridEl, state.cells, "stat-cell", `<span class="k"></span><span class="v"></span>`);
  fill(state.cmpTabsEl, state.cmpTabs, "cmp-tab", "");
  // Up to 8 tabs fit in one row; more are split evenly over two
  const perRow = metrics.length <= 8 ? metrics.length : Math.ceil(metrics.length / 2);
  state.cmpTabsEl.style.gridTemplateColumns = `repeat(${perRow}, 1fr)`;
}

// The scales offered for a chart: those of the indicator, an index for comparisons, and the share of the world for totals
function chartModesFor(state) {
  const m = state.metric;
  const modes = [...m.chartModes];
  const map = store.get(m.dataKey);
  const entries = state.countries.map(id => map.get(id)).filter(Boolean);
  // An index needs values above zero: it says nothing about a deficit or a growth rate
  if (entries.length > 1 && entries.every(e => e.min.value > 0)) {
    modes.push({ id: "idx", label: "100", title: "Index: every line starts from 100, in the first common year or in the selected one" });
  }
  const isTotal = m.key === "gdp" || m.key === "population" || (groupData && groupData.ruleOf.get(m.key) === "sum");
  if (!level.isRegions && isTotal && !state.countries.includes(WORLD) && map.has(WORLD)) {
    modes.push({ id: "share", label: "% Wld", title: "Share of the world total" });
  }
  return modes;
}
function chartModeOf(state) {
  const modes = chartModesFor(state);
  return (modes.find(md => md.id === state.modes[state.metric.key]) || modes[0]).id;
}

function renderPopup(state, animate) {
  const m = state.metric;
  const multi = state.countries.length > 1;
  state.el.classList.toggle("compare", multi);
  state.el.classList.toggle("has-measure", !!m.variants);
  buildIndicatorCells(state);
  showSources(state.sourceEl, [m], false, state.countries);
  const notes = [...dataNotes(m, state.countries), ...borderNotes(state.countries)];
  state.notesBtn.hidden = !notes.length && !definitionOf(m).length;
  state.notesBtn.classList.toggle("quiet", notes.every(note => note.minor));
  if (notesButton === state.notesBtn) closeDataNotes(); // it was about the previous chart
  const only = multi ? null : state.countries[0];
  const regions = only && regionsText(only);
  state.regionsBtn.textContent = GROUPS.has(only) ? `${memberCount(only)} ›` : regions ? `See ${regions} ›` : "";
  if (!state.countries.includes(state.highlight)) state.highlight = null;

  if (multi) {
    state.isoEl.textContent = "CMP";
    state.nameEl.textContent = state.countries.map(i => countryNames.get(i) || i).join(" · ");
    buildCompareList(state);
  } else {
    state.isoEl.textContent = GROUPS.has(only) ? "GROUP" : only;
    state.nameEl.textContent = countryNames.get(state.countries[0]) || state.countries[0];
    state.cmpListEl.innerHTML = "";
    state.rowEls = new Map();
  }
  state.nameEl.title = state.nameEl.textContent;
  state.cells.forEach((cell, key) => cell.classList.toggle("active", key === m.key));

  // Rebuild Y-scale toggle for this metric
  const modes = chartModesFor(state);
  const current = chartModeOf(state);
  state.scaleGroupEl.innerHTML = "";
  modes.forEach(md => {
    const b = document.createElement("button");
    b.className = "scale-btn" + (md.id === current ? " active" : "");
    b.textContent = md.label;
    b.title = md.title || "Switch Y-axis scale";
    b.addEventListener("click", () => {
      if (chartModeOf(state) === md.id) return;
      state.modes[m.key] = md.id;
      renderPopup(state, false);
    });
    state.scaleGroupEl.appendChild(b);
  });

  updatePopupValues(state);
  renderChart(state, animate);
  scheduleArcs();
}
