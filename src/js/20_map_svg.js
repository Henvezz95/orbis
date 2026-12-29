// =========================================================================
// THE MAP AS A PICTURE — the globe or the flat map as on screen, in a frame with title, legend
//     and credits, saved as SVG or PNG. The functions that draw the map on screen
//     (07_globe_canvas.js) draw it here too, on something that writes SVG instead of pixels.
// =========================================================================
const SVG_NS = "http://www.w3.org/2000/svg";
function svgNode(name, attributes = {}) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

// The part of a canvas context that the map needs. Each fill or stroke becomes a path in "group";
// gradients and clipping areas go to "defs".
class SvgContext {
  constructor(group, defs) {
    this.group = group;
    this.defs = defs;
    this.saved = [];
    this.dash = [];
    this.lineWidth = 1;
    this.beginPath();
  }

  // ---- The current path. Points that would not move by 0.01 px are left out. ----
  beginPath() {
    this.d = [];
    this.last = "";
  }

  add(command, x, y) {
    const at = `${+x.toFixed(2)},${+y.toFixed(2)}`;
    if (command === "L" && at === this.last) return;
    this.d.push(command, at);
    this.last = at;
  }

  moveTo(x, y) {
    this.add("M", x, y);
  }

  lineTo(x, y) {
    this.add("L", x, y);
  }

  closePath() {
    this.d.push("Z");
    this.last = "";
  }

  arc(x, y, r) { // the map only has full circles
    const half = `A${+r.toFixed(2)},${+r.toFixed(2)} 0 1 1 `;
    this.add("M", x + r, y);
    this.add(half, x - r, y);
    this.add(half, x + r, y);
    this.closePath();
  }

  // ---- Painting ----
  fill() {
    this.paint({ fill: this.fillStyle });
  }

  stroke() {
    const dash = this.dash.length ? { "stroke-dasharray": this.dash.join(" ") } : {};
    this.paint({ fill: "none", stroke: this.strokeStyle, "stroke-width": this.lineWidth, "stroke-linejoin": this.lineJoin || "miter", ...dash });
  }

  paint(attributes) {
    if (!this.d.length) return;
    const path = svgNode("path", { d: this.d.join("") });
    Object.entries(attributes).forEach(([key, value]) => {
      const color = (key === "fill" || key === "stroke") && value !== "none" && !value.id && d3.color(value);
      if (value.id) path.setAttribute(key, `url(#${value.id})`);
      else path.setAttribute(key, color ? color.formatHex() : value);
      if (color && color.opacity < 1) path.setAttribute(`${key}-opacity`, color.opacity); // programs for drawings do not know rgba()
    });
    this.group.append(path);
  }

  setLineDash(dash) {
    this.dash = dash;
  }

  createRadialGradient(x0, y0, _, cx, cy, r) { // from the centre
    const gradient = svgNode("radialGradient", { id: this.newId(), gradientUnits: "userSpaceOnUse", cx, cy, r });
    this.defs.append(gradient);
    return {
      id: gradient.id,
      addColorStop: (offset, color) => gradient.append(svgNode("stop", { offset, "stop-color": d3.color(color).formatHex() }))
    };
  }

  // ---- Clipping: until restore(), paths go to a group with the clipping area ----
  save() {
    const { group, dash, lineWidth, fillStyle, strokeStyle } = this;
    this.saved.push({ group, dash, lineWidth, fillStyle, strokeStyle });
  }

  clip() {
    const id = this.newId();
    const area = svgNode("clipPath", { id });
    area.append(svgNode("path", { d: this.d.join("") }));
    this.defs.append(area);
    const clipped = svgNode("g", { "clip-path": `url(#${id})` });
    this.group.append(clipped);
    this.group = clipped;
  }

  restore() {
    Object.assign(this, this.saved.pop());
  }

  newId() {
    return `map-${this.defs.childNodes.length}`;
  }
}

// Draws the map at rest into an SVG group, in pixels of the screen
function drawMapInto(group, defs, view) {
  globeCtx = new SvgContext(group, defs);
  try {
    if (mapMode === "flat") drawFlatMap(view);
    else drawGlobe(view, false);
  } finally {
    globeCtx = screenCtx;
  }
}

// { svg, name, width, height }, in the colours of the current theme
function mapPicture() {
  const view = currentView();
  if (!currentMap() || !view.w || !view.h) {
    showToast("Map is not ready yet");
    return null;
  }
  const m = activeMetric;
  const pad = 20;
  const width = 960;
  const headH = 54;
  const mapH = 480;
  const credit = wrapText(creditText([m]), Math.floor((width - pad * 2 - 120) / 5.75)); // 5.75 px per letter
  const height = headH + mapH + 60 + 13 * credit.length;
  const [ink, muted, border] = ["--text", "--muted", "--border"].map(themeColor);
  const title = `${m.label} (${viewYear === null ? "Latest" : viewYear})`;

  const svg = svgNode("svg", { viewBox: `0 0 ${width} ${height}`, width, height, "font-family": EXPORT_FONT });
  const add = (name, attributes, parent = svg) => {
    const node = svgNode(name, attributes);
    parent.append(node);
    return node;
  };
  const ruler = document.createElement("canvas").getContext("2d");
  const write = (text, x, y, size, fill, weight = 400, anchor = "start") => {
    ruler.font = `${weight} ${size}px ${EXPORT_FONT}`;
    add("text", { x, y, "font-size": `${size}px`, "font-weight": weight, fill, "text-anchor": anchor }).textContent = fitText(ruler, text, width - pad * 2);
  };
  add("title").textContent = title;
  const defs = add("defs");
  add("rect", { x: 1, y: 1, width: width - 2, height: height - 2, fill: themeColor("--win-bg"), stroke: border, "stroke-width": 2 });
  write(title, pad, 28, 16, ink, 700);
  write(`${m.unit}${m.variants ? ` · ${gdpMeasure}` : ""}`, pad, 44, 11, muted);

  // The part of the screen with the map, as large as the frame allows
  const { w, h, cx, cy, k } = view;
  const [[left, top], [right, bottom]] = mapMode === "flat"
    ? d3.geoPath(flatProjection).bounds({ type: "Sphere" }) : [[cx - k, cy - k], [cx + k, cy + k]];
  const [x0, y0, x1, y1] = [Math.max(0, left - 3), Math.max(0, top - 3), Math.min(w, right + 3), Math.min(h, bottom + 3)];
  const ratio = Math.min((width - pad * 2) / (x1 - x0), mapH / (y1 - y0));
  const frame = add("clipPath", { id: "map-frame" }, defs);
  add("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, frame);
  const [dx, dy] = [(width - (x1 - x0) * ratio) / 2 - x0 * ratio, headH + (mapH - (y1 - y0) * ratio) / 2 - y0 * ratio];
  const group = add("g", { transform: `translate(${dx},${dy}) scale(${ratio})`, "clip-path": "url(#map-frame)" });
  drawMapInto(group, defs, view);

  // Legend colour bar
  const bar = { x: pad, y: headH + mapH + 10, width: 280, height: 10 };
  const gradient = add("linearGradient", { id: "map-legend" }, defs);
  const colorOf = colorScales.get(m.dataKey);
  const [d0, d1] = [m.color.domain[0], m.color.domain[m.color.domain.length - 1]];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const value = m.color.type === "log" ? d0 * Math.pow(d1 / d0, t) : d0 + (d1 - d0) * t;
    add("stop", { offset: t, "stop-color": d3.color(colorOf(value)).formatHex() }, gradient);
  }
  add("rect", { ...bar, fill: "url(#map-legend)", stroke: border });
  m.legendTicks.forEach(value => {
    const p = legendPos(m, value);
    write(m.fmtAxis(value), bar.x + p * bar.width, bar.y + bar.height + 12, 9.5, muted, 400, p < 0.06 ? "start" : p > 0.94 ? "end" : "middle");
  });
  credit.forEach((line, i) => write(line, pad, height - 14 - 13 * (credit.length - 1 - i), 9.5, muted));
  write("Orbis Terrarum", width - pad, height - 14, 10, ink, 700, "end");
  return { svg, name: `map-${slug(m.label)}-${viewYear === null ? "latest" : viewYear}`, width, height };
}

const exportMapSvg = () => savePictureAsSvg(mapPicture());
const exportMapPng = () => savePictureAsPng(mapPicture());
