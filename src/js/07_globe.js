// =========================================================================
// GLOBE RENDERING & INTERACTION (D3 ORTHOGRAPHIC)
// =========================================================================
const stageEl = document.getElementById("stage");
const globeBox = byId("globe-box");
const globeCanvas = byId("globe"); // drawn by 07_globe_canvas.js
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

// Flat Equal Earth projection (toggled from View menu or key M)
let mapMode = "globe";
let flatPan = [0, 0];
let flatZoom = 1;
const flatProjection = d3.geoEqualEarth();
function syncFlatProjection() {
  const { cx, cy, scale } = globeFrame();
  const baseFlat = Math.min(scale * 0.56, (stageEl.clientWidth - 16) / 5.42); // the whole world: 5.42 times the scale wide
  flatProjection.scale(baseFlat * flatZoom).translate([cx + flatPan[0], cy + flatPan[1]]);
}
function setMapMode(mode) {
  const next = mode === "flat" ? "flat" : "globe";
  if (next === mapMode) return;
  mapMode = next;
  const box = document.getElementById("flat-map");
  if (box) box.checked = mapMode === "flat";
  if (mapMode === "flat") {
    if (typeof glCanvas !== "undefined") glCanvas.style.visibility = "";
    syncFlatProjection();
  }
  hideTooltip();
  redrawGlobe();
}

// Move the globe, keeping the zoom level
function placeGlobe({ cx, cy, scale }) {
  const zoom = projection.scale() / baseScale;
  baseScale = scale;
  projection.translate([cx, cy]).scale(scale * zoom);
  syncFlatProjection();
  placeBanner({ cx, cy });
}
const fitGlobe = () => placeGlobe(globeFrame());

// The colour of every place, and the outline of those shown in a window with the colour of
// their series (the front window wins); returns the outlines: id -> colour
function colorPlaces() {
  const outline = new Map();
  const shown = Array.from(openWindows.values())
    .sort((a, b) => (+a.el.style.zIndex || 0) - (+b.el.style.zIndex || 0))
    .flatMap(st => st.countries.map(id => [id, seriesColor(st, id)]));
  // A group outlines all its countries, except those with a line of their own
  shown.filter(([id]) => GROUPS.has(id)).forEach(([id, color]) => GROUPS.get(id).members.forEach(iso3 => outline.set(iso3, color)));
  shown.forEach(([id, color]) => outline.set(id, color));
  const map = currentMap();
  if (map) {
    [...map.others, ...map.striped].forEach(shape => { shape.fill = shape.themed && themeColor(shape.themed); });
    [...map.places, ...map.dots].forEach(shape => {
      shape.fill = getCountryFill(shape.id);
      shape.outline = outline.get(shape.id) || null;
    });
  }
  return outline;
}

function updateCountryFills() {
  const outline = colorPlaces();
  if (currentMap()) scheduleRepaint();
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
  if (mapMode === "flat") {
    const ratio = scale / Math.max(1, projection.scale());
    flatZoom = Math.max(0.8, Math.min(level.maxZoom, flatZoom * ratio));
    syncFlatProjection();
    scheduleRedraw();
    return;
  }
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
    pinchStart = { dist: Math.max(1, pointerDistance()), scale: projection.scale(), flatZoom };
  } else if (activePointers.size === 1) {
    rotateStart = { rot: projection.rotate(), pos: Array.from(activePointers.values())[0], pan: flatPan.slice() };
  }
}

function onGlobePointerMove(e) {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinchStart && activePointers.size >= 2) {
    wasDragged = true;
    const ratio = pointerDistance() / pinchStart.dist;
    if (mapMode === "flat") {
      flatZoom = Math.max(0.8, Math.min(level.maxZoom, pinchStart.flatZoom * ratio));
      syncFlatProjection();
      scheduleRedraw();
    } else {
      setZoom(pinchStart.scale * ratio);
    }
  } else if (rotateStart) {
    const dx = e.clientX - rotateStart.pos[0];
    const dy = e.clientY - rotateStart.pos[1];
    if (Math.hypot(dx, dy) > 3) wasDragged = true;
    if (mapMode === "flat") {
      flatPan = [rotateStart.pan[0] + dx, rotateStart.pan[1] + dy];
      syncFlatProjection();
      scheduleRedraw();
      return;
    }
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

globeCanvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  hideTooltip();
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
globeCanvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
  const sensitivity = event.ctrlKey ? 0.01 : 0.0015;
  setZoom(projection.scale() * Math.exp(-event.deltaY * unit * sensitivity));
}, { passive: false });

// Safari trackpad pinch arrives as gesture events. On iOS these fire alongside the
// touch pointers, which already drive the pinch, so only use them when no touch is active.
let gestureStartScale = null;
globeCanvas.addEventListener("gesturestart", (e) => {
  e.preventDefault();
  gestureStartScale = projection.scale();
});
globeCanvas.addEventListener("gesturechange", (e) => {
  e.preventDefault();
  if (gestureStartScale !== null && activePointers.size === 0) setZoom(gestureStartScale * e.scale);
});
globeCanvas.addEventListener("gestureend", (e) => {
  e.preventDefault();
  gestureStartScale = null;
});

// Smoothly rotate globe to a country's centroid
function focusCountry(iso3) {
  if (phone.on && !phoneReadyToFocus(iso3)) return;
  const centroid = GROUPS.has(iso3) ? groupCentre(iso3) : countryAnchor.get(iso3);
  if (!centroid || isNaN(centroid[0])) return;
  if (mapMode === "flat") {
    const pt = flatProjection(centroid);
    if (!pt) return;
    const { cx, cy } = globeFrame();
    const targetPan = [flatPan[0] + (cx - pt[0]), flatPan[1] + (cy - pt[1])];
    const interp = d3.interpolate(flatPan, targetPan);
    d3.transition().duration(500).ease(d3.easeCubicInOut).tween("pan", () => t => {
      flatPan = interp(t);
      syncFlatProjection();
      redrawGlobe();
    });
    return;
  }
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

// ---- The place under the mouse or the finger ----
let hovered = null;   // shape under the mouse
let lastHover = null; // { event, shape, area }: keeps the tooltip in sync when the indicator or the year changes

function setHovered(shape) {
  if (shape === hovered) return;
  hovered = shape;
  globeCanvas.classList.toggle("on-place", !!shape && shape.isPlace);
  if (!activePointers.size) requestAnimationFrame(() => paintGlobe(false));
}

function hideTooltip() {
  lastHover = null;
  tooltipEl.style.display = "none";
  setHovered(null);
}

globeCanvas.addEventListener("pointermove", event => {
  if (event.pointerType === "touch" || activePointers.size) return; // the globe is being turned
  const { shape, area } = findAt(...d3.pointer(event, globeCanvas));
  if (!shape) {
    hideTooltip();
    return;
  }
  setHovered(shape);
  showTooltip(event, shape, area);
});
globeCanvas.addEventListener("pointerleave", hideTooltip);

globeCanvas.addEventListener("click", event => {
  if (wasDragged) return;
  const [x, y] = d3.pointer(event, globeCanvas);
  const isTouch = phone.on || event.pointerType === "touch";
  // Fingers are wide: a tap in the sea next to a small island or country counts for it. On land,
  // the dot of a microstate needs a larger map, or it would get the taps on the country around it.
  const { shape } = findAt(x, y, !isTouch || projection.scale() > 450 ? 2 : 0);
  const near = !shape && isTouch && currentMap() && smallPlaceNear(x, y, { size: 22, reach: 12 });
  if (shape && shape.claim) {
    if (isTouch) showToast(`${shape.name}: ${NOT_AGREED}, so no data. It is ${shape.claim}.`);
  } else if (shape || near) {
    pickPlace(event, shape || near.shape);
  }
});

// A click or tap on a place opens its chart, or adds it to a comparison
function pickPlace(event, { id: iso3, name }) {
  if (phone.on) pickPlaceOnPhone(iso3, name);
  else if (event.shiftKey) addToFrontWindow(iso3);
  else openCountryWindow(iso3);
}

const NOT_AGREED = "status not agreed";
const capitalized = text => text[0].toUpperCase() + text.slice(1);
function showTooltip(event, shape, area) {
  lastHover = { event, shape, area };
  fillTooltip(shape, area);
  tooltipEl.style.display = "block";
  const w = tooltipEl.offsetWidth || 190;
  const h = tooltipEl.offsetHeight || 85;
  tooltipEl.style.left = `${Math.min(window.innerWidth - w - 6, event.clientX + 14)}px`;
  tooltipEl.style.top = `${Math.min(window.innerHeight - h - 6, event.clientY + 14)}px`;
}

function fillTooltip(shape, area) {
  const iso3 = shape.id;
  if (shape.claim) {
    ttName.textContent = shape.name;
    ttVal.textContent = "No data";
    ttYear.textContent = NOT_AGREED;
    ttHint.textContent = capitalized(shape.claim);
    return;
  }
  const m = activeMetric;
  ttName.textContent = countryNames.get(iso3) || shape.name;
  const pt = pointAt(m, iso3, viewYear);
  if (pt) {
    ttVal.textContent = m.fmt(pt.value);
    const carried = viewYear !== null && pt.year !== viewYear ? " (carried)" : "";
    ttYear.textContent = `${m.unitShort} · ${pt.year}${carried}`;
    const rank = rankInfo.ranks.get(iso3);
    const lines = [];
    if (level.isRegions) lines.push(level.parentName(iso3));
    if (m.note) lines.push(m.note(pt.value));
    if (rank) lines.push(`#${rank} of ${rankInfo.total} (highest first)`);
    if (eventsLocal && viewYear !== null) {
      localEventsAt(iso3, viewYear).filter(ev => concerns(ev, activeMetric.key)).forEach(ev => lines.push(`<span style="color:var(--accent)">&#9873; ${eventLabel(ev)}</span>`));
    }
    if (area) lines.push(`${capitalized(NOT_AGREED)}: ${area.claim}`);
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
}
