// =========================================================================
// PICTURES — a chart window or the map as a picture of its own, with title, legend and credits
//     Everything is drawn again for the chosen shape and theme, never stretched. A picture is
//     { name, title, width, height, svg, paint(ctx, scale) }; the map has no svg, it is drawn on a canvas.
//     Used by the save window (20_save_window.js); the frames of videos are in 20_video_scenes.js.
// =========================================================================
const EXPORT_FONT = "Menlo, Consolas, 'DejaVu Sans Mono', monospace";
const PICTURE_PAD = 18;
const LINE_CHART_SIZE = 0.8; // of the sizes in SHAPES: a line chart has less in it, so its text can be larger

function wrapText(text, maxChars) {
  const lines = [""];
  text.split(" ").forEach(word => {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length > maxChars) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  });
  return lines;
}

function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

// Items of a legend, as many in a row as fit: rows of { i, x }. "extra" is the room for the colour of each
function flowRows(ctx, texts, room, gap, extra) {
  const rows = [[]];
  let used = 0;
  texts.forEach((text, i) => {
    const w = ctx.measureText(text).width + extra;
    if (used + w > room && used) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push({ i, x: used });
    used += w + gap;
  });
  return rows;
}

// A copy that looks the same outside the page: in an image, and in programs for drawings, which know
// less of SVG than browsers do
function standaloneSvg(svgEl, theme) {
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
    ["fill", "stroke"].forEach(name => {
      const [, themed] = (n.getAttribute(name) || "").match(/^var\((--[\w-]+)\)$/) || [];
      if (themed) n.setAttribute(name, colorIn(theme, themed));
    });
    if (n.getAttribute("dominant-baseline") === "central") {
      n.removeAttribute("dominant-baseline");
      n.setAttribute("dy", "0.35em");
    }
    if (n.getAttribute("paint-order") === "stroke") { // the edge around a text becomes a text of its own, below it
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

// An SVG as an image for a canvas, "scale" times as large; throws if the browser cannot do it
async function imageOfSvg(svgEl, theme, scale = 1) {
  const copy = standaloneSvg(svgEl, theme);
  ["width", "height"].forEach(name => copy.setAttribute(name, Math.ceil(copy.getAttribute(name) * scale)));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await img.decode();
  return img;
}

// The chart of a window, drawn again away from the page: { svg, copy }, the copy of its state has notes for the subtitle
function redrawnChart(st, w, h) {
  const chartBox = makeEl("div", "popup-chart-box", makeEl("div", "chart-hover-tag"));
  const copy = { ...st, chartBox, size: [w, h] };
  if (st.draw) st.draw(copy);
  else renderChart(copy, false);
  d3.timerFlush(); // changes without a duration are still made by timers: starts them,
  d3.timerFlush(); // and ends them
  return { svg: chartBox.querySelector("svg"), copy };
}

// Below the sources in every picture and video: where they come from
const BRAND = "Orbis Terrarum";
const REPO_ADDRESS = "github.com/Henvezz95/orbis";
const BRAND_H = 15;

const chartTitle = st => (st.kind ? st.pngTitle() : `${st.countries.map(c => countryNames.get(c) || c).join(" · ")} — ${st.metric.label}`);

// The picture of a chart window, or null if it has no data. "shape" is one of SHAPES; without a size
// it is that of the chart on the page. Transparent: without paper, to put on a coloured slide
function chartPicture(st, { shape, theme, transparent }) {
  return inTheme(theme, () => {
    const onPage = st.chartBox.querySelector("svg");
    if (!onPage) return null;
    const size = st.kind ? 1 : LINE_CHART_SIZE;
    const pad = PICTURE_PAD;
    const width = shape.w ? shape.w * size : Math.max(+onPage.getAttribute("width") + pad * 2, 420);
    const room = width - pad * 2;
    const ruler = document.createElement("canvas").getContext("2d");
    const m = st.metric || activeMetric;
    const title = chartTitle(st);
    const legend = st.kind ? st.pngLegend()
      : st.countries.length > 1 ? st.countries.map(c => ({ color: seriesColor(st, c), text: countryNames.get(c) || c })) : [];
    const letters = Math.floor(room / 5.75); // 5.75 px each
    let credit = wrapText(st.kind ? st.pngSource() : creditText([m], st.countries), letters);
    if (shape.w && credit.length > 4) {
      credit = wrapText(st.kind === "bubble" ? sourceNames(bubbleMetrics(st)) : sourceNames([m], st.countries), letters);
    }

    const titleLines = wrapText(title, Math.floor(room / 8.5)).slice(0, 3); // 8.5 px per letter
    ruler.font = `10.5px ${EXPORT_FONT}`;
    const legendRows = legend.length ? flowRows(ruler, legend.map(item => item.text), room, 16, 15) : [];
    // Its length is not known yet: how a chart is scaled is only said once it is drawn
    const textBelow = shown => (st.kind ? st.pngSubtitle(shown)
      : `${shown.scaleNote ? shown.scaleNote.long : m.unit}${viewYear !== null ? ` · marker at ${viewYear}` : ""}`);
    const subtitleLines = shown => wrapText(textBelow(shown), Math.floor(room / 6.65)).slice(0, 2); // 11 px
    const headH = 19 + 17 * titleLines.length + 14 * subtitleLines(st).length;
    const footH = (legendRows.length ? 18 * legendRows.length + 4 : 0) + 12 + 12 * credit.length + BRAND_H + pad;
    const chartH = shape.h ? shape.h * size - headH - footH : +onPage.getAttribute("height");
    const height = headH + chartH + footH;
    const { svg: chart, copy } = redrawnChart(st, room, chartH);

    const svg = d3.create("svg").attr("viewBox", `0 0 ${width} ${height}`).attr("width", width).attr("height", height);
    svg.append("title").text(title);
    if (!transparent) {
      svg.append("rect").attr("x", 1).attr("y", 1).attr("width", width - 2).attr("height", height - 2)
        .attr("fill", "var(--win-bg)").attr("stroke", "var(--border)").attr("stroke-width", 2);
    }
    const write = (text, x, y, size, color, weight = 400, space = room) => {
      ruler.font = `${weight} ${size}px ${EXPORT_FONT}`;
      return svg.append("text").attr("x", x).attr("y", y).attr("font-size", `${size}px`).attr("font-weight", weight).attr("fill", color)
        .text(fitText(ruler, text, space));
    };
    titleLines.forEach((line, i) => write(line, pad, 26 + 17 * i, 14, "var(--text)", 700));
    subtitleLines(copy).forEach((line, i) => write(line, pad, 25 + 17 * titleLines.length + 14 * i, 11, "var(--muted)"));
    const plot = svg.append("g").attr("transform", `translate(${pad},${headH})`).node();
    plot.append(...chart.childNodes);
    if (transparent) plot.querySelectorAll("rect[fill='var(--plot-bg)']").forEach(rect => rect.setAttribute("fill", "none"));
    legendRows.forEach((row, line) => row.forEach(({ i, x }) => {
      const y = headH + chartH + 12 + line * 18;
      svg.append("rect").attr("x", pad + x).attr("y", y - 8).attr("width", 10).attr("height", 10).attr("fill", legend[i].color);
      write(legend[i].text, pad + x + 15, y + 1, 10.5, "var(--text)", 400, room - 15);
    }));
    credit.forEach((line, i) => write(line, pad, height - 12 - BRAND_H - 12 * (credit.length - 1 - i), 9.5, "var(--muted)"));
    write(BRAND, pad, height - 12, 10, "var(--text)", 700);
    write(REPO_ADDRESS, pad + ruler.measureText(BRAND).width + 10, height - 12, 9.5, "var(--muted)");
    return {
      name: slug(title), title, width, height, svg: svg.node(),
      async paint(ctx, scale) {
        ctx.drawImage(await imageOfSvg(svg.node(), theme, scale), 0, 0, ctx.canvas.width, ctx.canvas.height);
      }
    };
  });
}

// Where the map goes in a box: as on the page, or without "shown" the whole box filled around the same
// middle. A map that is smaller than the screen is as large as the box allows.
function mapPlace(shape, room, most) {
  const { w, h, cx, cy, k } = currentView();
  const isFlat = mapMode === "flat";
  if (!shape.w) { // the part of the page with the map
    const [[left, top], [right, bottom]] = isFlat ? d3.geoPath(flatProjection).bounds({ type: "Sphere" }) : [[cx - k, cy - k], [cx + k, cy + k]];
    const [x0, y0, x1, y1] = [Math.max(0, left - 3), Math.max(0, top - 3), Math.min(w, right + 3), Math.min(h, bottom + 3)];
    const ratio = Math.min(room / (x1 - x0), 520 / (y1 - y0));
    const [px, py] = isFlat ? flatProjection.translate() : [cx, cy];
    return { w: (x1 - x0) * ratio, h: (y1 - y0) * ratio, cx: (px - x0) * ratio, cy: (py - y0) * ratio, k: (isFlat ? flatProjection.scale() : k) * ratio };
  }
  if (!isFlat) return { w: room, h: most, cx: room / 2, cy: most / 2, k: (Math.min(room, most) / 2 - 2) * Math.max(1, k / baseScale) };
  const size = Math.min((room - 4) / 5.42, (most - 4) / 2.64) * Math.max(1, flatZoom); // the world is 5.42 by 2.64 times its scale
  const pan = flatZoom > 1 ? flatPan.map(v => v * size / flatProjection.scale()) : [0, 0];
  return { w: room, h: most, cx: room / 2 + pan[0], cy: most / 2 + pan[1], k: size };
}

// The picture of the globe or the flat map as it is now
function mapPicture({ shape, theme, transparent }) {
  const m = activeMetric;
  const pad = PICTURE_PAD;
  const width = shape.w || (mapMode === "flat" || phone.on ? 800 : 640);
  const room = width - pad * 2;
  const credit = wrapText(creditText([m]), Math.floor(room / 5.75));
  const titleLines = wrapText(`${m.label} (${viewYear === null ? "latest" : viewYear})`, Math.floor(room / 8.5)).slice(0, 2);
  const headH = 33 + 17 * titleLines.length;
  const footH = 46 + 12 * credit.length + BRAND_H + 12;
  const place = mapPlace(shape, room, shape.h && shape.h - headH - footH);
  const height = headH + place.h + footH;
  return {
    name: `map-${slug(m.label)}-${viewYear === null ? "latest" : viewYear}`, title: m.label, width, height, svg: null,
    async paint(ctx, scale) {
      const colors = name => colorIn(theme, name);
      const write = (text, x, y, size, color, weight = 400) => {
        ctx.font = `${weight} ${size}px ${EXPORT_FONT}`;
        ctx.fillStyle = colors(color);
        ctx.fillText(fitText(ctx, text, room), x, y);
      };
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (!transparent) {
        ctx.fillStyle = colors("--win-bg");
        ctx.fillRect(0, 0, width + 1, height + 1);
        ctx.strokeStyle = colors("--border");
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, width - 2, height - 2);
      }
      titleLines.forEach((line, i) => write(line, pad, 26 + 17 * i, 14, "--text", 700));
      write(`${m.unit}${m.variants ? ` · ${gdpMeasure}` : ""}`, pad, headH - 8, 11, "--muted");

      ctx.save();
      ctx.translate((width - place.w) / 2, headH);
      ctx.beginPath();
      ctx.rect(0, 0, place.w, place.h);
      ctx.clip();
      paintMapOn(ctx, theme, place);
      ctx.restore();

      // The colours, with their values below
      const [barW, barH, y] = [Math.min(280, room - 80), 10, headH + place.h + 12];
      const gradient = ctx.createLinearGradient(pad, 0, pad + barW, 0);
      const [d0, d1] = [m.color.domain[0], m.color.domain[m.color.domain.length - 1]];
      d3.range(0, 1.01, 0.1).forEach(t => {
        gradient.addColorStop(Math.min(1, t), colorScales.get(m.dataKey)(m.color.type === "log" ? d0 * Math.pow(d1 / d0, t) : d0 + (d1 - d0) * t));
      });
      ctx.lineWidth = 1;
      ctx.strokeStyle = colors("--border");
      [[pad, barW, gradient], [pad + barW + 14, barH, colors("--no-data")]].forEach(([x, w, fill]) => {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, barH);
        ctx.strokeRect(x, y, w, barH);
      });
      write("no data", pad + barW + 29, y + 9, 9.5, "--muted");
      m.legendTicks.forEach(v => {
        const p = legendPos(m, v);
        ctx.textAlign = p < 0.06 ? "left" : p > 0.94 ? "right" : "center";
        write(m.fmtAxis(v), pad + p * barW, y + barH + 12, 9.5, "--muted");
      });
      ctx.textAlign = "left";
      credit.forEach((line, i) => write(line, pad, height - 12 - BRAND_H - 12 * (credit.length - 1 - i), 9.5, "--muted"));
      write(BRAND, pad, height - 12, 10, "--text", 700);
      write(REPO_ADDRESS, pad + ctx.measureText(BRAND).width + 10, height - 12, 9.5, "--muted");
    }
  };
}
