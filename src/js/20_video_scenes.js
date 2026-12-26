// =========================================================================
// VIDEO SCENES — the bubble chart, the rankings and the distribution, drawn on a canvas at any moment between
//     two years. The chart on the page moves with d3 transitions, which cannot be stopped at an
//     exact moment; here each year has a layout, and the time in between is a mix of two.
//     A scene is { years, colors, title, subtitle(year), credit, legend, prepare(w, h, scale), draw(ctx, position) }:
//     position 0 is the first year, 1 the second one, 1.5 halfway to the third.
// =========================================================================
const mix = (a, b, f) => a + (b - a) * f;
const SCENE_COLORS = { ink: "--ink", muted: "--muted", soft: "--soft-text", paper: "--win-bg", plot: "--plot-bg", grid: "--plot-stroke", world: "--ref-line", accent: "--accent" };
const sceneColors = theme => Object.fromEntries(Object.entries(SCENE_COLORS).map(([key, name]) => [key, colorIn(theme, name)]));
const NAMED_BUBBLES = 7; // the places with an open chart, then the largest ones
const MIN_NAME_YEARS = 4; // a name that fits for less time than this is not shown

function setFont(ctx, size, weight = 400) {
  ctx.font = `${weight} ${size}px ${EXPORT_FONT}`;
}

// Text with an edge in the colour of the plot, readable on top of bubbles
function haloText(ctx, text, x, y, color, edge) {
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.strokeStyle = edge;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// The years worth showing: from the first one in which a good part of the places have data
function yearsWithData(first, last, count) {
  const years = d3.range(first, last + 1);
  const counts = years.map(count);
  const enough = Math.max(1, d3.max(counts) / 4);
  return years.slice(counts.findIndex(n => n >= enough));
}

// The layout of each year is made once; "at" gives the two around a moment and how far it is between them
function layoutsOf(years, make) {
  const made = new Map();
  const get = year => {
    if (!made.has(year)) made.set(year, make(year));
    return made.get(year);
  };
  return position => {
    const i = Math.min(Math.floor(position), years.length - 1);
    const next = Math.min(i + 1, years.length - 1);
    return { from: get(years[i]), to: get(years[next]), f: position - i };
  };
}

function bubbleScene(st, theme) {
  const colors = sceneColors(theme);
  const settings = { xKey: st.xKey, yKey: st.yKey, xLog: st.xLog, yLog: st.yLog };
  const { trend, regionFocus, weighted } = st;
  const [mX, mY] = [st.xKey, st.yKey].map(key => METRIC_BY_KEY.get(key));
  const [rangeX, rangeY] = [mX, mY].map(m => yearRange.get(m.dataKey));
  const opened = inTheme(theme, windowCountryColors);
  let view, axes, layoutAt, width, height;

  const years = yearsWithData(Math.max(rangeX[0], rangeY[0]), Math.min(rangeX[1], rangeY[1]),
    year => bubbleRows({ mX, mY, xLog: st.view.xLog, yLog: st.view.yLog }, year).length);
  const lastRows = bubbleRows(st.view, years[years.length - 1]);
  const names = new Map(opened);
  lastRows.filter(d => !opened.has(d.iso3) && (regionFocus === null || d.region === regionFocus))
    .slice(0, Math.max(0, NAMED_BUBBLES - opened.size)).forEach(d => names.set(d.iso3, colors.ink));
  const trails = new Map();

  const layout = (year, before) => {
    const rows = bubbleRows(view, year);
    const byId = new Map(rows.map(d => [d.iso3, d]));
    const named = Array.from(names.keys()).filter(iso3 => byId.has(iso3));
    const { fit, line } = trend ? bubbleTrend(view, rows, regionFocus, weighted) : { fit: null };
    return {
      fit, line,
      names: placeNames(named.map(iso3 => bubbleWithName(view, byId.get(iso3), opened.has(iso3))), view, before),
      bubbles: new Map(rows.map(d => [d.iso3, { x: view.xScale(d.x), y: view.yScale(d.y), r: Math.max(2, view.rScale(d.pop)), region: d.region }]))
    };
  };

  // Year by year, because where a name goes depends on where it was
  const makeLayouts = () => {
    const made = [];
    years.forEach((year, i) => made.push(layout(year, i ? made[i - 1].names : undefined)));
    names.forEach((_, iso3) => {
      if (opened.has(iso3)) return;
      for (let start = 0, i = 0; i <= made.length; i++) {
        if (i < made.length && made[i].names.has(iso3)) continue;
        if (i - start < MIN_NAME_YEARS) made.slice(start, i).forEach(l => l.names.delete(iso3));
        start = i + 1;
      }
    });
    return new Map(years.map((year, i) => [year, made[i]]));
  };

  return {
    years, colors,
    title: `${mY.label} vs ${mX.label}`,
    credit: creditText(bubbleMetrics(st)),
    names: sourceNames(bubbleMetrics(st)),
    legend: level.groups.map((text, i) => ({ text, color: level.groupColors[i] })),
    subtitle(year) {
      const { fit } = layoutAt(years.indexOf(year)).from;
      return `Bubble size = population${fit ? ` · R² ${fit.r2.toFixed(2)}${weighted ? ", weighted by population" : ""}` : ""}`;
    },
    async prepare(w, h, scale) {
      [width, height] = [w, h];
      view = drawBubblePlot(settings, w, h);
      const layouts = makeLayouts();
      layoutAt = layoutsOf(years, year => layouts.get(year));
      names.forEach((_, iso3) => trails.set(iso3, opened.has(iso3) ? trailPoints(view, iso3) : []));
      const image = await imageOfSvg(view.svg, theme, scale);
      axes = document.createElement("canvas");
      axes.width = Math.round(w * scale);
      axes.height = Math.round(h * scale);
      axes.getContext("2d").drawImage(image, 0, 0, axes.width, axes.height);
    },
    draw(ctx, position) {
      const { from, to, f } = layoutAt(position);
      const { margin, innerW, innerH } = view;
      ctx.drawImage(axes, 0, 0, width, height);
      ctx.save();
      ctx.translate(margin.left, margin.top);
      ctx.beginPath();
      ctx.rect(-2, -2, innerW + 4, innerH + 4);
      ctx.clip();

      const lines = [from.line || to.line, to.line || from.line];
      if (lines[0]) {
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = colors.ink;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        [0, 1].forEach(i => ctx[i ? "lineTo" : "moveTo"](mix(lines[0][i][0], lines[1][i][0], f), mix(lines[0][i][1], lines[1][i][1], f)));
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // A place that has no data in one of the two years grows out of nothing, or shrinks away
      const bubbles = Array.from(new Set([...from.bubbles.keys(), ...to.bubbles.keys()]), iso3 => {
        const [a, b] = [from.bubbles.get(iso3), to.bubbles.get(iso3)];
        const [start, end] = [a || { ...b, r: 0 }, b || { ...a, r: 0 }];
        return { iso3, region: start.region, x: mix(start.x, end.x, f), y: mix(start.y, end.y, f), r: mix(start.r, end.r, f) };
      }).sort((a, b) => b.r - a.r);

      const now = years[0] + position;
      const current = new Map(bubbles.map(d => [d.iso3, d]));
      trails.forEach((points, iso3) => {
        const past = points.filter(p => p[2] <= now);
        const end = current.get(iso3);
        if (!past.length || !end) return;
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = ctx.fillStyle = names.get(iso3);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        past.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](p[0], p[1]));
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        past.filter(p => p[2] % 5 === 0).forEach(p => {
          ctx.beginPath();
          ctx.arc(p[0], p[1], 1.7, 0, 7);
          ctx.fill();
        });
      });

      bubbles.forEach(d => {
        ctx.strokeStyle = opened.has(d.iso3) ? colors.ink : DOT_BORDER.color;
        ctx.globalAlpha = regionFocus === null || d.region === regionFocus ? 0.86 : 0.1;
        ctx.fillStyle = level.groupColors[d.region];
        ctx.lineWidth = opened.has(d.iso3) ? 2.2 : 0.7;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, 7);
        ctx.fill();
        ctx.stroke();
      });

      setFont(ctx, 10, 800);
      ctx.textAlign = "left";
      names.forEach((color, iso3) => {
        const d = current.get(iso3);
        const [a, b] = [from.names.get(iso3), to.names.get(iso3)];
        if (!d || !(a || b)) return;
        const [start, end] = [a || b, b || a];
        ctx.globalAlpha = mix(a ? 1 : 0, b ? 1 : 0, f);
        const line = f < 0.5 ? start.line : end.line;
        if (line) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(d.x + line[0], d.y + line[1]);
          ctx.lineTo(d.x + line[2], d.y + line[3]);
          ctx.stroke();
        }
        haloText(ctx, shortName(iso3, 16), d.x + mix(start.x, end.x, f), d.y + mix(start.y, end.y, f), color, colors.plot);
      });
      ctx.restore();
    }
  };
}

function rankScene(st, theme) {
  const colors = sceneColors(theme);
  const m = activeMetric;
  const { mode, regionFilter, minPop } = st;
  const filter = { regionFilter, minPop };
  const [first, last] = yearRange.get(m.dataKey);
  const years = yearsWithData(first, last, year => rankRows(m, mode, year, filter).length);
  const most = d3.max(years, year => rankRows(m, mode, year, filter).length);
  const opened = inTheme(theme, windowCountryColors);
  const margin = { left: 138, right: 62 };
  let layoutAt, width, height, count, rowH, barsW;

  const layout = year => {
    const rows = rankRows(m, mode, year, filter);
    const world = m.worldLine ? pointAtKey(m.dataKey, level.aggregate, year) : null;
    return {
      year,
      extent: rankExtent(rows.slice(0, count)),
      world: world && world.value,
      places: new Map(rows.map((d, i) => [d.iso3, { ...d, place: Math.min(i, count + 1) }]))
    };
  };

  return {
    years, colors,
    title: rankTitle(st),
    credit: creditText([m]),
    names: sourceNames([m]),
    legend: rankLegend(st),
    subtitle: () => m.unit,
    async prepare(w, h) {
      [width, height] = [w, h];
      count = Math.max(5, Math.min(20, Math.floor(h / 19)));
      count = Math.min(count, most);
      rowH = Math.min(26, h / (count + 0.7)); // with room for the name of the world's line
      barsW = w - margin.left - margin.right;
      layoutAt = layoutsOf(years, layout);
    },
    draw(ctx, position) {
      const { from, to, f } = layoutAt(position);
      const swap = d3.easeCubicInOut(Math.max(0, Math.min(1, (f - 0.25) * 2))); // bars change places quickly, then rest
      const shown = f < 0.5 ? from : to; // numbers are those of the nearest year, never something in between
      const [lo, hi] = [0, 1].map(i => mix(from.extent[i], to.extent[i], f));
      const x = value => margin.left + (value - lo) / (hi - lo) * barsW;
      const textY = rowH / 2 + 3.7;

      const rows = Array.from(new Set([...from.places.keys(), ...to.places.keys()]), iso3 => {
        const [a, b] = [from.places.get(iso3), to.places.get(iso3)];
        const [start, end] = [a || { ...b, place: count + 1 }, b || { ...a, place: count + 1 }];
        return { iso3, place: mix(start.place, end.place, swap), value: mix(start.value, end.value, f), label: shown.places.get(iso3) || a || b };
      }).filter(d => d.place < count).sort((a, b) => b.label.rank - a.label.rank); // the higher one passes in front

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width + PICTURE_PAD, count * rowH);
      ctx.clip();
      rows.forEach(d => {
        const y = d.place * rowH;
        const isOpen = opened.has(d.iso3);
        const [x0, x1] = [x(Math.min(0, d.value)), x(Math.max(0, d.value))];
        ctx.globalAlpha = Math.min(1, count - d.place); // fades where it leaves the list
        ctx.fillStyle = colors.paper; // hides the row that it passes
        ctx.fillRect(0, y + 1, width, rowH - 2);
        ctx.fillStyle = regionColor(d.iso3);
        ctx.fillRect(x0, y + 2, Math.max(1, x1 - x0), rowH - 4);
        if (isOpen) {
          ctx.strokeStyle = colors.ink;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(x0, y + 2, Math.max(1, x1 - x0), rowH - 4);
        }
        ctx.textAlign = "left";
        setFont(ctx, 9.5);
        ctx.fillStyle = colors.soft;
        ctx.fillText(`#${d.label.rank}`, margin.left - 132, y + textY);
        setFont(ctx, 10, 700);
        ctx.fillStyle = colors.ink;
        ctx.fillText(`${m.fmtShort(d.label.value)}${d.label.year !== shown.year ? "*" : ""}`, x1 + 4, y + textY);
        ctx.textAlign = "right";
        setFont(ctx, 10.5, isOpen ? 800 : 400);
        ctx.fillStyle = opened.get(d.iso3) || colors.ink;
        ctx.fillText(shortName(d.iso3, 16), margin.left - 6, y + textY);
      });
      ctx.restore();

      ctx.save();
      setFont(ctx, 8.5);
      ctx.fillStyle = colors.muted;
      if (rows.some(d => d.label.year !== shown.year)) {
        ctx.textAlign = "right";
        ctx.fillText("* earlier year", width, count * rowH + 10);
      }
      if (from.world !== null && to.world !== null) {
        const world = mix(from.world, to.world, f);
        if (world >= lo && world <= hi) {
          ctx.strokeStyle = colors.world;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x(world), 0);
          ctx.lineTo(x(world), count * rowH);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.textAlign = "center";
          ctx.fillText(`${level.aggregateName} ${m.fmtShort(shown.world)}`, x(world), count * rowH + 10);
        }
      }
      ctx.restore();
    }
  };
}

function distScene(st, theme) {
  const colors = sceneColors(theme);
  const m = activeMetric;
  const { isLog } = st.view;
  const [first, last] = yearRange.get(m.dataKey);
  const years = yearsWithData(first, last, year => distRows(m, isLog, year).length);
  const opened = inTheme(theme, windowCountryColors);
  let view, axes, layoutAt, width, height;

  const layout = (year, before) => {
    const rows = distRows(m, isLog, year);
    const dots = new Map(rows.map(d => [d.iso3, {
      x: view.xScale(d.value), y: view.yScale(d.region) + distJitter(d.iso3), region: d.region,
      r: opened.has(d.iso3) ? Math.max(4.5, view.rScale(d.pop)) : view.rScale(d.pop)
    }]));
    const named = Array.from(opened.keys()).filter(iso3 => dots.has(iso3));
    return {
      dots,
      names: placeNames(named.map(iso3 => ({ id: iso3, text: shortName(iso3, 16), must: true, ...dots.get(iso3) })), view, before),
      median: d3.median(rows, d => d.value),
      medians: new Map(distMedians(rows).map(d => [d.region, view.xScale(d.median)]))
    };
  };

  return {
    years, colors,
    title: `Distribution · ${m.label}`,
    credit: creditText([m]),
    names: sourceNames([m]),
    legend: level.groups.map((text, i) => ({ text, color: level.groupColors[i] })),
    subtitle: () => `${m.unit} · bars mark the median of each region`,
    async prepare(w, h, scale) {
      [width, height] = [w, h];
      view = drawDistPlot(m, isLog, w, h);
      const made = [];
      years.forEach((year, i) => made.push(layout(year, i ? made[i - 1].names : undefined)));
      layoutAt = layoutsOf(years, year => made[years.indexOf(year)]);
      const image = await imageOfSvg(view.svg, theme, scale);
      axes = document.createElement("canvas");
      axes.width = Math.round(w * scale);
      axes.height = Math.round(h * scale);
      axes.getContext("2d").drawImage(image, 0, 0, axes.width, axes.height);
    },
    draw(ctx, position) {
      const { from, to, f } = layoutAt(position);
      const shown = f < 0.5 ? from : to;
      const vertical = (x, y0, y1, lineWidth, dash = []) => {
        ctx.lineWidth = lineWidth;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y1);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      ctx.drawImage(axes, 0, 0, width, height);
      ctx.save();
      ctx.translate(view.margin.left, view.margin.top);

      const x = mix(view.xScale(from.median), view.xScale(to.median), f);
      ctx.strokeStyle = ctx.fillStyle = colors.ink;
      ctx.globalAlpha = 0.55;
      vertical(x, 0, view.innerH, 1, [4, 3]);
      ctx.globalAlpha = 1;
      setFont(ctx, 8.5, 700);
      ctx.textAlign = "center";
      ctx.fillText(`median ${m.fmtShort(shown.median)}`, Math.max(32, Math.min(view.innerW - 32, x)), -3);

      const dots = Array.from(new Set([...from.dots.keys(), ...to.dots.keys()]), iso3 => {
        const [a, b] = [from.dots.get(iso3), to.dots.get(iso3)];
        const [start, end] = [a || { ...b, r: 0 }, b || { ...a, r: 0 }];
        return { iso3, region: start.region, x: mix(start.x, end.x, f), y: mix(start.y, end.y, f), r: mix(start.r, end.r, f) };
      }).sort((a, b) => opened.has(a.iso3) - opened.has(b.iso3) || b.r - a.r);
      dots.forEach(d => {
        ctx.globalAlpha = opened.has(d.iso3) ? 1 : 0.68;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, 7);
        ctx.fillStyle = level.groupColors[d.region];
        ctx.fill();
        ctx.lineWidth = opened.has(d.iso3) ? 2.2 : 0.6;
        ctx.strokeStyle = opened.has(d.iso3) ? colors.ink : DOT_BORDER.color;
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.ink;
      shown.medians.forEach((at, region) => {
        const [a, b] = [from.medians.get(region), to.medians.get(region)];
        const y = view.yScale(region);
        vertical(a === undefined || b === undefined ? at : mix(a, b, f), y - 11, y + 11, 2.2);
      });

      ctx.textAlign = "left";
      setFont(ctx, 10, 800);
      dots.filter(d => opened.has(d.iso3)).forEach(d => {
        const [a, b] = [from.names.get(d.iso3), to.names.get(d.iso3)];
        const [start, end] = [a || b, b || a];
        ctx.globalAlpha = mix(a ? 1 : 0, b ? 1 : 0, f);
        haloText(ctx, shortName(d.iso3, 16), d.x + mix(start.x, end.x, f), d.y + mix(start.y, end.y, f), opened.get(d.iso3), colors.plot);
      });
      ctx.restore();
    }
  };
}

// ---- The frame around a scene: title, year, legend, timeline and credits ----

// Where everything goes for this size; "scene" is prepared for the room that is left
async function frameOf(scene, W, H, scale) {
  const ctx = document.createElement("canvas").getContext("2d");
  const room = W - 2 * PICTURE_PAD;
  const letters = Math.floor(room / 5.15); // letters of the credits in a line
  let credit = wrapText(scene.credit, letters);
  if (credit.length > 2) credit = wrapText(scene.names, letters);
  const title = wrapText(scene.title, Math.floor((room - 70) / 9.1)).slice(0, 2);
  setFont(ctx, 10);
  const legend = flowRows(ctx, scene.legend.map(item => item.text), room, 14, 15);
  const top = 20 + 18 * title.length + 18;
  const bottom = 14 + 15 * legend.length + 24 + 11 * credit.length + 18;
  await scene.prepare(room, H - top - bottom, scale);
  return { W, H, room, credit, title, legend, top, bottom };
}

function drawFrame(ctx, scene, frame, position) {
  const { W, H, room, top } = frame;
  const { years, colors } = scene;
  const year = years[Math.min(Math.round(position), years.length - 1)];
  ctx.fillStyle = colors.paper;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = "left";
  ctx.fillStyle = colors.ink;
  setFont(ctx, 15, 700);
  frame.title.forEach((line, i) => ctx.fillText(fitText(ctx, line, room - 70), PICTURE_PAD, 30 + 18 * i));
  ctx.fillStyle = colors.muted;
  setFont(ctx, 10.5);
  ctx.fillText(fitText(ctx, scene.subtitle(year), room - 70), PICTURE_PAD, 30 + 18 * frame.title.length - 1);
  ctx.textAlign = "right";
  ctx.fillStyle = colors.accent;
  setFont(ctx, 27, 800);
  ctx.fillText(year, W - PICTURE_PAD, 40);
  ctx.textAlign = "left";

  ctx.save();
  ctx.translate(PICTURE_PAD, top);
  scene.draw(ctx, position);
  ctx.restore();

  let y = H - frame.bottom + 14 + 8;
  setFont(ctx, 10);
  frame.legend.forEach(row => {
    row.forEach(({ i, x }) => {
      ctx.fillStyle = scene.legend[i].color;
      ctx.fillRect(PICTURE_PAD + x, y - 8, 9, 9);
      ctx.fillStyle = colors.ink;
      ctx.fillText(fitText(ctx, scene.legend[i].text, room - 15), PICTURE_PAD + x + 14, y);
    });
    y += 15;
  });

  // Timeline, with the first and the last year at its ends
  const [x0, x1] = [PICTURE_PAD + 32, W - PICTURE_PAD - 32];
  const at = mix(x0, x1, years.length > 1 ? position / (years.length - 1) : 1);
  setFont(ctx, 9.5, 700);
  ctx.fillStyle = colors.muted;
  ctx.fillText(years[0], PICTURE_PAD, y + 5);
  ctx.textAlign = "right";
  ctx.fillText(years[years.length - 1], W - PICTURE_PAD, y + 5);
  ctx.textAlign = "left";
  ctx.fillStyle = colors.grid;
  ctx.fillRect(x0, y, x1 - x0, 3);
  ctx.fillStyle = colors.accent;
  ctx.fillRect(x0, y, at - x0, 3);
  ctx.beginPath();
  ctx.arc(at, y + 1.5, 4.5, 0, 7);
  ctx.fill();
  y += 22;

  setFont(ctx, 8.5);
  ctx.fillStyle = colors.muted;
  frame.credit.forEach(line => {
    ctx.fillText(line, PICTURE_PAD, y);
    y += 11;
  });
  setFont(ctx, 9, 700);
  ctx.fillStyle = colors.ink;
  const brand = "Orbis Terrarum";
  ctx.fillText(brand, PICTURE_PAD, y + 1);
  const brandW = ctx.measureText(brand).width;
  ctx.fillStyle = colors.muted;
  setFont(ctx, 9);
  ctx.fillText("henvezz95.github.io/orbis", PICTURE_PAD + brandW + 10, y + 1);
}
