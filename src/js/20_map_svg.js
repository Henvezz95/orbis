// =========================================================================
// THE MAP AS SVG — a stand-in for the context of a canvas that writes SVG instead of pixels, so that
//     the picture of the map (mapPicture in 20_pictures.js) is drawn by the same code in every format.
//     It has only what that code needs: circles are always full, and the scale is always 1.
// =========================================================================
class SvgContext {
  constructor({ title, width, height }) {
    this.svg = this.node("svg", { viewBox: `0 0 ${width} ${height}`, width, height, "font-family": EXPORT_FONT });
    this.defs = this.node("defs");
    this.svg.append(this.node("title"), this.defs);
    this.svg.firstChild.textContent = title;
    this.group = this.svg; // where the next shape goes
    this.ruler = document.createElement("canvas").getContext("2d");
    this.saved = [];
    this.state = { font: "", textAlign: "left", fillStyle: "#000", strokeStyle: "#000", lineWidth: 1, lineJoin: "miter", dash: [] };
    Object.assign(this, this.state);
    this.beginPath();
  }

  node(name, attributes = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  define(name, attributes) {
    const node = this.node(name, { id: `map-${this.defs.childNodes.length}`, ...attributes });
    this.defs.append(node);
    return node;
  }

  // Programs for drawings do not know rgba(): { fill, "fill-opacity" }
  paintOf(name, style) {
    if (style.id) return { [name]: `url(#${style.id})` };
    const color = d3.color(style);
    return { [name]: color.formatHex(), ...(color.opacity < 1 ? { [name === "stop-color" ? "stop-opacity" : `${name}-opacity`]: color.opacity } : {}) };
  }

  // ---- The current path, to 0.01 px; points that do not move are left out ----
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

  rect(x, y, w, h) {
    this.moveTo(x, y);
    [[x + w, y], [x + w, y + h], [x, y + h]].forEach(point => this.lineTo(...point));
    this.closePath();
  }

  arc(x, y, r) {
    const half = `A${+r.toFixed(2)},${+r.toFixed(2)} 0 1 1 `;
    this.moveTo(x + r, y);
    this.add(half, x - r, y);
    this.add(half, x + r, y);
    this.closePath();
  }

  // ---- Drawing ----
  draw(attributes) {
    if (this.d.length) this.group.append(this.node("path", { d: this.d.join(""), ...attributes }));
  }

  fill() {
    this.draw(this.paintOf("fill", this.fillStyle));
  }

  stroke() {
    this.draw({
      fill: "none", ...this.paintOf("stroke", this.strokeStyle), "stroke-width": this.lineWidth, "stroke-linejoin": this.lineJoin,
      ...(this.dash.length ? { "stroke-dasharray": this.dash.join(" ") } : {})
    });
  }

  fillRect(x, y, width, height) {
    this.group.append(this.node("rect", { x, y, width, height, ...this.paintOf("fill", this.fillStyle) }));
  }

  strokeRect(x, y, width, height) {
    this.group.append(this.node("rect", { x, y, width, height, fill: "none", ...this.paintOf("stroke", this.strokeStyle), "stroke-width": this.lineWidth }));
  }

  fillText(text, x, y) {
    const [, weight, size] = this.font.match(/^(\d+) ([\d.]+px)/);
    const anchor = { left: "start", center: "middle", right: "end" }[this.textAlign];
    const node = this.node("text", { x, y, "font-size": size, "font-weight": weight, "text-anchor": anchor, ...this.paintOf("fill", this.fillStyle) });
    node.textContent = text;
    this.group.append(node);
  }

  measureText(text) {
    this.ruler.font = this.font;
    return this.ruler.measureText(text);
  }

  setLineDash(dash) {
    this.dash = dash;
  }

  // ---- Gradients ----
  gradient(name, attributes) {
    const node = this.define(name, { gradientUnits: "userSpaceOnUse", ...attributes });
    return {
      id: node.id,
      addColorStop: (offset, color) => node.append(this.node("stop", { offset: +offset.toFixed(3), ...this.paintOf("stop-color", color) }))
    };
  }

  createLinearGradient(x1, y1, x2, y2) {
    return this.gradient("linearGradient", { x1, y1, x2, y2 });
  }

  createRadialGradient(x0, y0, r0, cx, cy, r) { // starts at its centre
    return this.gradient("radialGradient", { cx, cy, r });
  }

  // ---- Moved or clipped shapes go to a group of their own, until restore() ----
  setTransform() { /* the scale is 1 */ }

  save() {
    this.saved.push(Object.keys(this.state).concat("group").map(name => [name, this[name]]));
  }

  restore() {
    Object.assign(this, Object.fromEntries(this.saved.pop()));
  }

  enterGroup(attributes) {
    const group = this.node("g", attributes);
    this.group.append(group);
    this.group = group;
  }

  translate(x, y) {
    this.enterGroup({ transform: `translate(${x},${y})` });
  }

  clip() {
    const area = this.define("clipPath");
    area.append(this.node("path", { d: this.d.join("") }));
    this.enterGroup({ "clip-path": `url(#${area.id})` });
  }
}

async function mapSvg(picture) {
  const ctx = new SvgContext(picture);
  await picture.paint(ctx, 1);
  return ctx.svg;
}
