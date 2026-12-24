// =========================================================================
// GLOBE RENDERING & INTERACTION (D3 ORTHOGRAPHIC)
// =========================================================================
const stageEl = document.getElementById("stage");
const svg = d3.select("#globe-svg");
const tooltipEl = document.getElementById("globe-tooltip");
const ttName = document.getElementById("tt-name");
const ttVal = document.getElementById("tt-val");
const ttYear = document.getElementById("tt-year");
const ttHint = document.getElementById("tt-hint");

// Where the globe goes: the middle of the stage, the space left by docked windows (12) or,
// on phones, the part above the chart sheet (33)
const GLOBE_SHARE = 0.41; // radius, as a share of the shorter side
let freeArea = null;      // { x, y, w, h } without docked windows, or null: the whole stage
let globeArea = null;     // the same without the legend
function globeFrame() {
  if (phone.on) return phoneGlobeFrame(phone.visible);
  const { x, y, w, h } = globeArea || {
    x: 0, y: 0, w: stageEl.clientWidth || window.innerWidth, h: stageEl.clientHeight || (window.innerHeight - 80)
  };
  return { cx: x + w / 2, cy: y + h / 2, scale: Math.min(w, h) * GLOBE_SHARE };
}

let baseScale = globeFrame().scale; // globe radius at zoom 1

const projection = d3.geoOrthographic()
  .scale(baseScale)
  .translate([globeFrame().cx, globeFrame().cy])
  .rotate([-14, -36, 0]) // Centered nicely on Europe/Mediterranean at load
  .clipAngle(90);

const pathGen = d3.geoPath(projection).digits(1); // 0.1 px is enough, and faster to draw
const graticule = d3.geoGraticule10();

const defs = svg.append("defs");
const oceanGrad = defs.append("radialGradient")
  .attr("id", "ocean-grad")
  .attr("cx", "38%")
  .attr("cy", "34%")
  .attr("r", "68%");
oceanGrad.append("stop").attr("offset", "0%").attr("stop-color", "#eef5f8");
oceanGrad.append("stop").attr("offset", "75%").attr("stop-color", "#d5e4ec");
oceanGrad.append("stop").attr("offset", "100%").attr("stop-color", "#bdd2de");

const globeG = svg.append("g").attr("class", "globe-group");

const spherePath = globeG.append("path")
  .datum({ type: "Sphere" })
  .attr("fill", "url(#ocean-grad)")
  .attr("stroke", "#1f242b")
  .attr("stroke-width", 2);

const gratPath = globeG.append("path")
  .datum(graticule)
  .attr("fill", "none")
  .attr("stroke", "#b7cad6")
  .attr("stroke-width", 0.6)
  .attr("stroke-dasharray", "2,2");

const countriesG = globeG.append("g").attr("class", "countries-layer");

let worldFeatures = [];
const featureByIso3 = new Map();

// Shapes coloured by the metric
const placePaths = () => (level.isRegions ? level.map.places : countriesG.selectAll("path.country-path"));

function redrawGlobe() {
  spherePath.attr("d", pathGen);
  gratPath.attr("d", pathGen);
  if (level.isRegions) level.map.draw(); // see 31_region_map.js
  else placePaths().attr("d", pathGen);
  updateArcs();
}

// Move the globe, keeping the zoom level
function placeGlobe({ cx, cy, scale }) {
  const zoom = projection.scale() / baseScale;
  baseScale = scale;
  projection.translate([cx, cy]).scale(scale * zoom);
}
const fitGlobe = () => placeGlobe(globeFrame());

// At most one redraw per frame while dragging or zooming
let redrawQueued = false;
function scheduleRedraw() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    redrawGlobe();
  });
}

function updateCountryFills() {
  // Outline every country shown in a window with its series color (front window wins)
  const outline = new Map();
  Array.from(openWindows.values())
    .sort((a, b) => (+a.el.style.zIndex || 0) - (+b.el.style.zIndex || 0))
    .forEach(st => st.countries.forEach(iso3 => outline.set(iso3, seriesColor(st, iso3))));
  placePaths()
    .attr("fill", d => getCountryFill(d.properties.iso3))
    .classed("selected", d => outline.has(d.properties.iso3))
    .style("stroke", d => outline.get(d.properties.iso3) || null);
  const signature = Array.from(outline.entries()).map(e => e.join(":")).sort().join("|");
  if (signature !== lastSelectionSignature) {
    lastSelectionSignature = signature;
    if (typeof toolWindows !== "undefined") toolWindows.forEach(st => st.onSelection && st.onSelection());
  }
}
let lastSelectionSignature = "";

// Globe gestures: one pointer (mouse or finger) rotates, two fingers pinch-zoom.
// Listeners for move/up go on window (no pointer capture) so clicks still reach countries.
const MIN_ZOOM = 0.6;
const activePointers = new Map(); // pointerId -> [clientX, clientY]
let rotateStart = null;           // { rot, pos } while one pointer is down
let pinchStart = null;            // { dist, scale } while two pointers are down
let wasDragged = false;

function setZoom(scale) {
  projection.scale(Math.max(baseScale * MIN_ZOOM, Math.min(baseScale * level.maxZoom, scale)));
  scheduleRedraw();
}

function pointerDistance() {
  const [a, b] = Array.from(activePointers.values());
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// (Re)start the gesture for the pointers currently down, e.g. pinch -> one finger left
function beginGesture() {
  rotateStart = null;
  pinchStart = null;
  if (activePointers.size >= 2) {
    pinchStart = { dist: Math.max(1, pointerDistance()), scale: projection.scale() };
  } else if (activePointers.size === 1) {
    rotateStart = { rot: projection.rotate(), pos: Array.from(activePointers.values())[0] };
  }
}

function onGlobePointerMove(e) {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinchStart && activePointers.size >= 2) {
    wasDragged = true;
    setZoom(pinchStart.scale * (pointerDistance() / pinchStart.dist));
  } else if (rotateStart) {
    const dx = e.clientX - rotateStart.pos[0];
    const dy = e.clientY - rotateStart.pos[1];
    if (Math.hypot(dx, dy) > 3) wasDragged = true;
    const k = 72 / projection.scale();
    projection.rotate([
      rotateStart.rot[0] + dx * k,
      Math.max(-85, Math.min(85, rotateStart.rot[1] - dy * k)),
      0
    ]);
    scheduleRedraw();
  }
}

function onGlobePointerUp(e) {
  if (!activePointers.delete(e.pointerId)) return;
  beginGesture();
  if (!activePointers.size) {
    window.removeEventListener("pointermove", onGlobePointerMove);
    window.removeEventListener("pointerup", onGlobePointerUp);
    window.removeEventListener("pointercancel", onGlobePointerUp);
  }
}

svg.on("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (!activePointers.size) {
    wasDragged = false;
    window.addEventListener("pointermove", onGlobePointerMove);
    window.addEventListener("pointerup", onGlobePointerUp);
    window.addEventListener("pointercancel", onGlobePointerUp);
  }
  activePointers.set(e.pointerId, [e.clientX, e.clientY]);
  beginGesture();
});

// Wheel / trackpad: mouse wheels send large deltas, trackpad pinch sends small
// deltas with ctrlKey set (Chrome, Edge, Firefox) -> exponential zoom handles both
svg.on("wheel", (event) => {
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
  const sensitivity = event.ctrlKey ? 0.01 : 0.0015;
  setZoom(projection.scale() * Math.exp(-event.deltaY * unit * sensitivity));
}, { passive: false });

// Safari trackpad pinch arrives as gesture events. On iOS these fire alongside the
// touch pointers, which already drive the pinch, so only use them when no touch is active.
let gestureStartScale = null;
svg.node().addEventListener("gesturestart", (e) => {
  e.preventDefault();
  gestureStartScale = projection.scale();
});
svg.node().addEventListener("gesturechange", (e) => {
  e.preventDefault();
  if (gestureStartScale !== null && activePointers.size === 0) setZoom(gestureStartScale * e.scale);
});
svg.node().addEventListener("gestureend", (e) => {
  e.preventDefault();
  gestureStartScale = null;
});

// Smoothly rotate globe to a country's centroid
function focusCountry(iso3) {
  if (phone.on && !phoneReadyToFocus(iso3)) return;
  const centroid = countryAnchor.get(iso3);
  if (!centroid || isNaN(centroid[0])) return;
  const target = [-centroid[0], -Math.max(-70, Math.min(70, centroid[1])), 0];
  const interp = d3.interpolate(projection.rotate(), target);
  d3.transition()
    .duration(650)
    .ease(d3.easeCubicInOut)
    .tween("rotate", () => t => {
      projection.rotate(interp(t));
      redrawGlobe();
    });
}

let lastHover = null; // keeps the tooltip in sync when the metric/year changes under a still mouse

// A click or tap on a place opens its chart, or adds it to a comparison
function pickPlace(event, iso3) {
  if (wasDragged) return;
  if (phone.on) pickPlaceOnPhone(iso3);
  else if (event.shiftKey) addToFrontWindow(iso3);
  else openCountryWindow(iso3);
}

function showTooltip(event, d) {
  if (event.pointerType === "touch") return; // a finger is rotating the globe
  lastHover = { event, d };
  const iso3 = d.properties.iso3;
  const m = activeMetric;
  ttName.textContent = countryNames.get(iso3) || d.properties.displayName;
  const pt = pointAt(m, iso3, viewYear);
  if (pt) {
    ttVal.textContent = m.fmt(pt.value);
    ttYear.textContent = `${m.unitShort} · ${pt.year}`;
    const rank = rankInfo.ranks.get(iso3);
    const lines = [];
    if (level.isRegions) lines.push(level.parentName(iso3));
    if (m.note) lines.push(m.note(pt.value));
    if (rank) lines.push(`#${rank} of ${rankInfo.total} (highest first)`);
    if (eventsLocal && viewYear !== null) {
      localEventsAt(iso3, viewYear).forEach(ev => lines.push(`<span style="color:var(--accent)">&#9873; ${eventLabel(ev)}</span>`));
    }
    lines.push("Click: chart · Shift+click: compare");
    ttHint.innerHTML = lines.join("<br>");
  } else {
    ttVal.textContent = "N/A";
    ttYear.textContent = viewYear === null ? "" : String(viewYear);
    const parent = level.parentName(iso3);
    ttHint.innerHTML = (parent ? `${parent}<br>` : "") + (hasAnyData(iso3)
      ? `No ${m.label} data${viewYear === null ? "" : " for this year"}<br>Click: chart · Shift+click: compare`
      : level.noDataText || "No data available");
  }
  tooltipEl.style.display = "block";
  const w = tooltipEl.offsetWidth || 190;
  const h = tooltipEl.offsetHeight || 85;
  tooltipEl.style.left = `${Math.min(window.innerWidth - w - 6, event.clientX + 14)}px`;
  tooltipEl.style.top = `${Math.min(window.innerHeight - h - 6, event.clientY + 14)}px`;
}
