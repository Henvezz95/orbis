// =========================================================================
// DRAWING THE GLOBE — on a canvas, instead of an element per country, so that it turns
// smoothly on phones and tablets. While it moves, 07_globe_webgl.js draws it if it can.
//     A map is { places, others, striped, dots, lines }:
//       places    shapes coloured by the indicator, others: shapes around them
//       striped   areas whose status is not agreed: { id, name, claim, fill, ... }, on top of the others
//       dots      { id, name, at, fill, outline }: places too small for a shape, such as Malta
//       lines     borders, each drawn once: [{ parts, color, width, dash }]
//     A shape is { id, name, cap, lines, polygons, fill, outline }. Its lines hold the points as
//     unit vectors, so turning the globe takes two multiplications each. The graphics chip draws
//     the same points: with fewer of them here, borders would jump whenever the globe stops.
//     Skipped: shapes behind the globe or outside the screen.
// =========================================================================
const screenCtx = globeCanvas.getContext("2d");
let globeCtx = screenCtx; // where the map is drawn: also a file (20_map_svg.js)
let worldMap = null; // the countries, once loaded (29_main.js)
const currentMap = () => (level.isRegions ? level.map : worldMap);

// ---- Shapes and lines as unit vectors: [x, y, z, x, y, z, ...] ----
const LONGEST_EDGE = 2.5 * DEG;
function unitVectors(line) {
  const out = [];
  let last = null;
  line.forEach(([lon, lat]) => {
    const c = Math.cos(lat * DEG);
    const p = [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)];
    if (last) {
      // Long straight borders follow the surface of the sphere
      const angle = Math.acos(Math.max(-1, Math.min(1, last[0] * p[0] + last[1] * p[1] + last[2] * p[2])));
      const steps = Math.ceil(angle / LONGEST_EDGE);
      for (let i = 1; i < steps; i++) out.push(...slerp(last, p, i / steps, angle));
    }
    out.push(...p);
    last = p;
  });
  return Float64Array.from(out);
}

// { cap: { x, y, z, radius }, lines }: cap is a circle around all the points
function drawable(coordinates) {
  const lines = coordinates.map(unitVectors);
  const sum = [0, 0, 0];
  lines.forEach(line => line.forEach((v, i) => { sum[i % 3] += v; }));
  const [x, y, z] = normalize3(sum);
  let nearest = 1;
  lines.forEach(line => {
    for (let i = 0; i < line.length; i += 3) nearest = Math.min(nearest, line[i] * x + line[i + 1] * y + line[i + 2] * z);
  });
  return { cap: { x, y, z, radius: Math.acos(Math.max(-1, nearest)) }, lines };
}

const polygonsOf = geometry => (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates);
// The lines of a shape and, for the graphics chip, its rings grouped by polygon
function drawableShape(geometry) {
  const shape = drawable(polygonsOf(geometry).flat());
  let used = 0;
  const polygons = polygonsOf(geometry).map(rings => {
    used += rings.length;
    return shape.lines.slice(used - rings.length, used);
  });
  return { ...shape, polygons };
}
const drawableLines = mesh => mesh.coordinates.flatMap(withoutEdges).map(line => drawable([line]));

// The shape of Antarctica runs along the edges of a flat map, which are no coasts
function withoutEdges(line) {
  const isEdge = ([lon, lat], [lon2, lat2]) => lat < -60 && lat2 < -60 && (Math.min(Math.abs(lon), Math.abs(lon2)) > 179.9 || Math.max(lat, lat2) < -89);
  const parts = [[]];
  line.forEach((point, i) => {
    if (i && isEdge(line[i - 1], point)) parts.push([]);
    parts[parts.length - 1].push(point);
  });
  return parts.filter(part => part.length > 1);
}

// ---- What the projection currently shows ----
function currentView() {
  const [cx, cy] = projection.translate();
  return viewOf({ w: globeCanvas.clientWidth, h: globeCanvas.clientHeight, cx, cy, k: projection.scale() });
}

// The same side of the globe in another place or size
function viewOf({ w, h, cx, cy, k }) {
  const corner = Math.max(...[0, w].flatMap(x => [0, h].map(y => Math.hypot(x - cx, y - cy))));
  const [lon, lat] = projection.rotate().map(angle => -angle * DEG);
  const [sinLon, cosLon, sinLat, cosLat] = [Math.sin(lon), Math.cos(lon), Math.sin(lat), Math.cos(lat)];
  return {
    w, h, cx, cy, k,
    reach: Math.asin(Math.min(1, corner / k)), // how far from the middle the screen shows
    right: [-sinLon, cosLon, 0],
    up: [-sinLat * cosLon, -sinLat * sinLon, cosLat],
    toward: [cosLat * cosLon, cosLat * sinLon, sinLat] // from the centre of the globe to the viewer
  };
}

const OUT_OF_VIEW = 0;
const ACROSS_EDGE = 1; // partly behind the globe
const IN_FRONT = 2;
function visibility({ x, y, z, radius }, { toward, reach }) {
  const angle = Math.acos(Math.max(-1, Math.min(1, x * toward[0] + y * toward[1] + z * toward[2])));
  if (angle > reach + radius) return OUT_OF_VIEW;
  return angle + radius > Math.PI / 2 - 0.01 ? ACROSS_EDGE : IN_FRONT;
}

// Adds a line to the current path. Behind the globe, points of a closed line move to its
// edge, and those of an open one are left out. Plain loops: this runs for every point.
function traceLine(line, view, isAcross, isClosed, pen = globeCtx) {
  const { cx, cy, k } = view;
  const [rx, ry] = view.right;
  const [ux, uy, uz] = view.up;
  const n = line.length;
  if (!isAcross) {
    pen.moveTo(cx + k * (line[0] * rx + line[1] * ry), cy - k * (line[0] * ux + line[1] * uy + line[2] * uz));
    for (let i = 3; i < n; i += 3) {
      pen.lineTo(cx + k * (line[i] * rx + line[i + 1] * ry), cy - k * (line[i] * ux + line[i + 1] * uy + line[i + 2] * uz));
    }
    if (isClosed) pen.closePath();
    return;
  }

  const [tx, ty, tz] = view.toward;
  const depthOf = i => line[i] * tx + line[i + 1] * ty + line[i + 2] * tz;
  let first = 0;
  while (first < n && depthOf(first) < 0) first += 3;
  if (first >= n) return; // all of it is behind
  let isDrawing = false;
  for (let i = isClosed ? 0 : first; i < n; i += 3) {
    let x = line[i] * rx + line[i + 1] * ry;
    let y = line[i] * ux + line[i + 1] * uy + line[i + 2] * uz;
    if (depthOf(i) < 0) {
      if (!isClosed) {
        isDrawing = false;
        continue;
      }
      const length = Math.hypot(x, y) || 1;
      x /= length;
      y /= length;
    }
    if (isDrawing) pen.lineTo(cx + k * x, cy - k * y);
    else pen.moveTo(cx + k * x, cy - k * y);
    isDrawing = true;
  }
  if (isClosed) pen.closePath();
}

// ---- Drawing ----
const GRATICULE = drawableLines(d3.geoGraticule10());
const faintGraticule = () => d3.color(themeColor("--graticule")).copy({ opacity: 0.5 }).formatRgb();

function fillShape(shape, view) {
  const seen = visibility(shape.cap, view);
  if (seen === OUT_OF_VIEW) return;
  globeCtx.beginPath();
  shape.lines.forEach(line => traceLine(line, view, seen === ACROSS_EDGE, true));
  if (shape.fill) {
    globeCtx.fillStyle = shape.fill;
    globeCtx.fill();
  }
  if (shape.claim) drawStripes(shape, view, seen === ACROSS_EDGE);
}

// Diagonal stripes: always equally wide on screen, but they move along with the area. Drawn as
// lines: with a repeated pattern, some phones stop drawing the rest of the globe.
// 07_globe_webgl.js draws the same ones.
const STRIPES = { period: 7, width: 1.5, color: [31, 36, 43], alpha: 0.45 }; // px; the period is measured along the screen's edge

// Follows the edge of an area like the canvas would, and notes where each stripe crosses it.
// Along a stripe x + y is the same everywhere, and x - y says how far along it a point is.
class StripePen {
  constructor(anchorX, anchorY, { w, h }) {
    this.offset = anchorX + anchorY + STRIPES.period / 2;
    this.first = -this.offset / STRIPES.period; // the stripes on screen
    this.last = (w + h - this.offset) / STRIPES.period;
    this.crossings = new Map(); // number of the stripe -> places
  }

  moveTo(x, y) {
    this.start = this.at = [x, y];
  }

  lineTo(x, y) {
    const [x0, y0] = this.at;
    this.at = [x, y];
    const [from, to] = [x0 + y0, x + y].map(sum => (sum - this.offset) / STRIPES.period);
    const end = Math.min(Math.max(from, to), this.last);
    for (let stripe = Math.ceil(Math.max(Math.min(from, to), this.first)); stripe < end; stripe++) {
      if (!this.crossings.has(stripe)) this.crossings.set(stripe, []);
      this.crossings.get(stripe).push(x0 - y0 + (stripe - from) / (to - from) * (x - y - x0 + y0));
    }
  }

  closePath() {
    this.lineTo(...this.start);
  }

  stroke() {
    globeCtx.beginPath();
    this.crossings.forEach((places, stripe) => {
      const sum = stripe * STRIPES.period + this.offset;
      places.sort((a, b) => a - b).forEach((place, i) => {
        globeCtx[i % 2 ? "lineTo" : "moveTo"]((sum + place) / 2, (sum - place) / 2); // in, out, in, out
      });
    });
    globeCtx.strokeStyle = `rgba(${STRIPES.color}, ${STRIPES.alpha})`;
    globeCtx.lineWidth = STRIPES.width;
    globeCtx.stroke();
  }
}

function drawStripes({ cap, lines }, view, isAcross) {
  const { cx, cy, k, right, up } = view;
  const pen = new StripePen(cx + k * (cap.x * right[0] + cap.y * right[1]), cy - k * (cap.x * up[0] + cap.y * up[1] + cap.z * up[2]), view);
  lines.forEach(line => traceLine(line, view, isAcross, true, pen));
  pen.stroke();
}

function strokeLines(list, view, color, width) {
  globeCtx.beginPath();
  list.forEach(({ cap, lines }) => {
    const seen = visibility(cap, view);
    if (seen !== OUT_OF_VIEW) lines.forEach(line => traceLine(line, view, seen === ACROSS_EDGE, false));
  });
  globeCtx.strokeStyle = color;
  globeCtx.lineWidth = width;
  globeCtx.stroke();
}

function drawOcean({ cx, cy, k }) {
  const gradient = globeCtx.createRadialGradient(cx - 0.24 * k, cy - 0.32 * k, 0, cx - 0.24 * k, cy - 0.32 * k, 1.36 * k);
  gradient.addColorStop(0, themeColor("--ocean-0"));
  gradient.addColorStop(0.75, themeColor("--ocean-1"));
  gradient.addColorStop(1, themeColor("--ocean-2"));
  globeCtx.beginPath();
  globeCtx.arc(cx, cy, k, 0, 2 * Math.PI);
  globeCtx.fillStyle = gradient;
  globeCtx.fill();
}

// Flat Equal Earth rendering using cached TopoJSON features on the 2D canvas
function unitVecsToLonLat(lines) {
  return lines.map(line => {
    const ring = [];
    for (let i = 0; i < line.length; i += 3) {
      const x = line[i], y = line[i + 1], z = line[i + 2];
      ring.push([Math.atan2(y, x) / DEG, Math.asin(Math.max(-1, Math.min(1, z))) / DEG]);
    }
    return ring;
  });
}

function flatFeature(shape) {
  if (!shape._geo) {
    const coords = shape.polygons
      ? shape.polygons.map(rings => unitVecsToLonLat(rings))
      : unitVecsToLonLat(shape.lines);
    shape._geo = shape.polygons
      ? { type: "MultiPolygon", coordinates: coords }
      : { type: "MultiLineString", coordinates: coords };
  }
  return shape._geo;
}

function paintFlatMap(view, resolution) {
  syncFlatProjection();
  const [width, height] = [Math.round(view.w * resolution), Math.round(view.h * resolution)];
  if (!width || !height) return;
  if (globeCanvas.width !== width || globeCanvas.height !== height) {
    globeCanvas.width = width;
    globeCanvas.height = height;
  }
  globeCtx.setTransform(resolution, 0, 0, resolution, 0, 0);
  globeCtx.clearRect(0, 0, view.w, view.h);
  drawFlatMap(view);
  Object.assign(globeCanvas.dataset, { map: level.id, mode: "flat", x: Math.round(view.cx), y: Math.round(view.cy), radius: Math.round(flatProjection.scale()) });
}

function drawFlatMap(view) {
  globeCtx.lineJoin = "round";
  const path = d3.geoPath(flatProjection, globeCtx);
  const sphere = { type: "Sphere" };
  globeCtx.beginPath();
  path(sphere);
  globeCtx.fillStyle = themeColor("--ocean-1");
  globeCtx.fill();

  globeCtx.beginPath();
  path(d3.geoGraticule10());
  globeCtx.strokeStyle = themeColor("--graticule");
  globeCtx.lineWidth = 0.5;
  globeCtx.stroke();

  const map = currentMap();
  if (map) {
    const drawShapes = list => list.forEach(shape => {
      if (!shape.fill && !shape.claim) return;
      globeCtx.beginPath();
      path(flatFeature(shape));
      if (shape.fill) {
        globeCtx.fillStyle = shape.fill;
        globeCtx.fill();
      }
      if (shape.claim) {
        globeCtx.save();
        globeCtx.clip();
        globeCtx.strokeStyle = "rgba(31, 36, 43, 0.4)";
        globeCtx.lineWidth = 1.2;
        globeCtx.beginPath();
        for (let d = -view.h; d < view.w + view.h; d += 7) {
          globeCtx.moveTo(d, 0);
          globeCtx.lineTo(d - view.h, view.h);
        }
        globeCtx.stroke();
        globeCtx.restore();
      }
    });
    drawShapes(map.others);
    drawShapes(map.places);
    const hoveredShape = hovered && hovered.isPlace && !hovered.at ? hovered : null;
    if (hoveredShape) {
      globeCtx.beginPath();
      path(flatFeature(hoveredShape));
      globeCtx.fillStyle = d3.color(hoveredShape.fill).darker(0.234);
      globeCtx.fill();
    }
    drawShapes(map.striped);
    map.lines.forEach(({ parts, color, width: lw, dash }) => {
      globeCtx.setLineDash(dash || []);
      globeCtx.strokeStyle = color;
      globeCtx.lineWidth = lw;
      globeCtx.beginPath();
      parts.forEach(part => path(flatFeature(part)));
      globeCtx.stroke();
    });
    globeCtx.setLineDash([]);
    map.places.forEach(shape => {
      if (!shape.outline) return;
      globeCtx.beginPath();
      path(flatFeature(shape));
      globeCtx.strokeStyle = shape.outline;
      globeCtx.lineWidth = 1.5;
      globeCtx.stroke();
    });
    if (hoveredShape && !hoveredShape.outline) {
      globeCtx.beginPath();
      path(flatFeature(hoveredShape));
      globeCtx.strokeStyle = "#000";
      globeCtx.lineWidth = 1.3;
      globeCtx.stroke();
    }
    map.dots.forEach(dot => {
      const [x, y, z] = dot.at;
      const ll = [Math.atan2(y, x) / DEG, Math.asin(Math.max(-1, Math.min(1, z))) / DEG];
      const pt = flatProjection(ll);
      if (!pt) return;
      const isHov = dot === hovered;
      globeCtx.beginPath();
      globeCtx.arc(pt[0], pt[1], 3.2 + (dot.outline || isHov ? 1 : 0), 0, 2 * Math.PI);
      globeCtx.fillStyle = isHov ? d3.color(dot.fill).darker(0.234) : dot.fill;
      globeCtx.fill();
      globeCtx.strokeStyle = dot.outline || (isHov ? "#000" : DOT_BORDER.color);
      globeCtx.lineWidth = dot.outline ? 2 : 0.9;
      globeCtx.stroke();
    });
  }
  globeCtx.beginPath();
  path(sphere);
  globeCtx.strokeStyle = themeColor("--border");
  globeCtx.lineWidth = 1.8;
  globeCtx.stroke();
}

// While the globe turns, the graphics chip draws it at the same resolution as at rest. The
// final picture, with its dashed lines, follows once nothing has changed for a moment.
const REST_AFTER = 130;            // ms
const MOST_PIXELS = 6e6;           // in motion; more than any phone or tablet needs
const SLOW_FRAME = 30;             // ms
const TRY_AGAIN_AFTER = 60 * 1000; // ms
let quality = 1;     // share of the full resolution in motion, lower on slow devices
let slowFrames = 0;  // in a row
let loweredAt = 0;
let frameTime = 16;  // ms, usual time between two frames while the globe moves
let lastDrawn = 0;
let restTimer = null;
let isGlShown = false; // the graphics chip has the globe; this canvas is empty

function paintGlobe(isMoving) {
  const view = currentView();
  const screen = window.devicePixelRatio || 1;
  const resolution = isMoving ? motionResolution() : Math.min(screen, 3);
  lastDrawn = performance.now();
  if (mapMode === "flat") {
    if (isGlShown) {
      isGlShown = false;
      glCanvas.style.visibility = "";
    }
    paintFlatMap(view, Math.min(screen, 2));
    return;
  }
  const onGl = isMoving && !!globeGl && !!currentMap() && globeGl.draw(currentMap(), view, resolution);
  if (onGl !== isGlShown) {
    isGlShown = onGl;
    glCanvas.style.visibility = onGl ? "visible" : "";
    globeCtx.clearRect(0, 0, view.w, view.h);
  }
  if (onGl) return;
  if (!isMoving) Object.assign(globeCanvas.dataset, { map: level.id, mode: "globe", x: Math.round(view.cx), y: Math.round(view.cy), radius: Math.round(view.k) }); // for the tests
  const [width, height] = [Math.round(view.w * resolution), Math.round(view.h * resolution)];
  if (!width || !height) return;
  if (globeCanvas.width !== width || globeCanvas.height !== height) {
    globeCanvas.width = width;
    globeCanvas.height = height;
  }
  globeCtx.setTransform(resolution, 0, 0, resolution, 0, 0);
  globeCtx.clearRect(0, 0, view.w, view.h);
  drawGlobe(view, isMoving);
}

function drawGlobe(view, isMoving) {
  globeCtx.lineJoin = "round";
  drawOcean(view);

  // Dashes are slow to draw: while moving, a fainter line looks the same
  if (!isMoving) globeCtx.setLineDash([2, 2]);
  strokeLines(GRATICULE, view, isMoving ? faintGraticule() : themeColor("--graticule"), 0.6);
  globeCtx.setLineDash([]);

  const map = currentMap();
  if (map) {
    map.others.forEach(shape => fillShape(shape, view));
    map.places.forEach(shape => fillShape(shape, view));
    const hoveredShape = hovered && hovered.isPlace && !hovered.at ? hovered : null;
    if (hoveredShape) fillShape({ ...hovered, fill: d3.color(hovered.fill).darker(0.234) }, view);
    map.striped.forEach(shape => fillShape(shape, view));
    map.lines.forEach(({ parts, color, width: lineWidth, dash }) => {
      globeCtx.setLineDash(dash && !isMoving ? dash : []);
      strokeLines(parts, view, color, lineWidth);
    });
    globeCtx.setLineDash([]);
    map.places.forEach(shape => {
      if (shape.outline) strokeLines([shape], view, shape.outline, 1.6);
    });
    if (hoveredShape && !hovered.outline) strokeLines([hovered], view, "#000", 1.35);
    drawDots(map.dots, view);
  }
  globeCtx.beginPath();
  globeCtx.arc(view.cx, view.cy, view.k, 0, 2 * Math.PI);
  globeCtx.strokeStyle = themeColor("--border");
  globeCtx.lineWidth = 2;
  globeCtx.stroke();
}

// The map as the page shows it, on another canvas and in another theme: for pictures. "place" is where the
// middle of the globe or flat map goes and how large it is: { w, h, cx, cy, k }
function paintMapOn(ctx, theme, place) {
  const [screenCtx, wasHovered] = [globeCtx, hovered];
  globeCtx = ctx;
  hovered = null;
  try {
    inTheme(theme, () => {
      colorPlaces();
      if (mapMode === "flat") {
        flatProjection.scale(place.k).translate([place.cx, place.cy]);
        drawFlatMap(place);
      } else {
        drawGlobe(viewOf(place), false);
      }
    });
  } finally {
    globeCtx = screenCtx;
    hovered = wasHovered;
    colorPlaces();
    syncFlatProjection();
  }
}

function motionResolution() {
  const { clientWidth: w, clientHeight: h } = globeCanvas;
  const full = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(MOST_PIXELS / Math.max(1, w * h)));
  return Math.max(Math.min(1, full), full * quality);
}

// How long the screen takes to show the next frame after one with a moving globe. The time
// between two pictures would not do: a finger can pause, and years follow each other slowly.
let watchedFrame = null;
function watchPace() {
  const start = document.timeline.currentTime;
  if (start === null || start === watchedFrame) return;
  watchedFrame = start;
  requestAnimationFrame(now => {
    const time = now - start;
    if (time <= 0 || phone.moving) return; // charts are redrawn while the sheet moves
    frameTime = 0.8 * frameTime + 0.2 * Math.min(300, time);
    slowFrames = time > SLOW_FRAME ? slowFrames + 1 : 0;
    if (slowFrames < 12) return;
    quality = Math.max(0.35, quality * 0.7);
    slowFrames = 0;
    loweredAt = now;
  });
}

function paintInMotion() {
  if (quality < 1 && performance.now() - loweredAt > TRY_AGAIN_AFTER) quality = 1; // perhaps something else was slow
  paintGlobe(true);
  watchPace();
  clearTimeout(restTimer);
  restTimer = setTimeout(() => paintGlobe(false), Math.max(REST_AFTER, Math.min(600, 3 * frameTime)));
}

function redrawGlobe() {
  paintInMotion();
  if (!phone.moving) updateArcs();
}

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

// Other colours, same position: sharp at once, as in every year of the playback, unless the
// colours change quickly (the year slider) or the globe is moving
let repaintQueued = false;
function scheduleRepaint() {
  if (repaintQueued) return;
  repaintQueued = true;
  requestAnimationFrame(() => {
    repaintQueued = false;
    if (performance.now() - lastDrawn < 100) paintInMotion();
    else paintGlobe(false);
  });
}

// ---- Dots: as large as needed to be seen, and slightly larger on a larger globe ----
const dotRadius = k => 2.3 + 2.7 * Math.max(0, Math.min(1, (k - 150) / 1400));
const dotPosition = ({ at: [x, y, z] }, { right: [rx, ry], up: [ux, uy, uz], toward: [tx, ty, tz], cx, cy, k }) => (
  x * tx + y * ty + z * tz > 0.03 ? [cx + k * (x * rx + y * ry), cy - k * (x * ux + y * uy + z * uz)] : null); // null: behind

const DOT_BORDER = { color: "#2a2f36", width: 0.9 };
function drawDots(dots, view) {
  dots.forEach(dot => {
    const at = dotPosition(dot, view);
    if (!at) return;
    const isHovered = dot === hovered;
    globeCtx.beginPath();
    globeCtx.arc(at[0], at[1], dotRadius(view.k) + (dot.outline || isHovered ? 1 : 0), 0, 2 * Math.PI);
    globeCtx.fillStyle = isHovered ? d3.color(dot.fill).darker(0.234) : dot.fill;
    globeCtx.fill();
    globeCtx.strokeStyle = dot.outline || (isHovered ? "#000" : DOT_BORDER.color);
    globeCtx.lineWidth = dot.outline ? 2 : isHovered ? 1.35 : DOT_BORDER.width;
    globeCtx.stroke();
  });
}

// The nearest dot up to "reach" px outside its edge: { shape, distance } or null
function dotNear(x, y, reach) {
  const view = currentView();
  let best = null;
  currentMap().dots.forEach(shape => {
    const at = dotPosition(shape, view);
    const distance = at ? Math.hypot(at[0] - x, at[1] - y) - dotRadius(view.k) : Infinity;
    if (distance <= reach && (!best || distance < best.distance)) best = { shape, distance };
  });
  return best;
}

// ---- What is at a point of the canvas: { shape, area }, where area is a disputed one ----
function findAt(x, y, dotReach = 2) {
  const map = currentMap();
  const view = currentView();
  if (mapMode === "flat") {
    if (!map) return { shape: null };
    if (dotReach) {
      let best = null;
      map.dots.forEach(dot => {
        const [dx, dy, dz] = dot.at;
        const pt = flatProjection([Math.atan2(dy, dx) / DEG, Math.asin(Math.max(-1, Math.min(1, dz))) / DEG]);
        if (!pt) return;
        const dist = Math.hypot(pt[0] - x, pt[1] - y) - 3.2;
        if (dist <= dotReach + 2 && (!best || dist < best.distance)) best = { shape: dot, distance: dist };
      });
      if (best) return { shape: best.shape };
    }
    const ll = flatProjection.invert([x, y]);
    if (!ll || isNaN(ll[0]) || isNaN(ll[1])) return { shape: null };
    const cl = Math.cos(ll[1] * DEG);
    const point = [cl * Math.cos(ll[0] * DEG), cl * Math.sin(ll[0] * DEG), Math.sin(ll[1] * DEG)];
    const find = shapes => shapes.find(shape => containsPoint(shape, point));
    const place = find(map.places);
    const area = find(map.striped);
    return place ? { shape: place, area } : { shape: area || find(map.others) || null };
  }
  const dot = map && dotReach && dotNear(x, y, dotReach);
  if (dot) return { shape: dot.shape };
  const [across, along] = [(x - view.cx) / view.k, (view.cy - y) / view.k];
  const depth = 1 - across * across - along * along;
  if (!map || depth < 0) return { shape: null };
  const point = view.right.map((v, i) => v * across + view.up[i] * along + view.toward[i] * Math.sqrt(depth));
  const find = shapes => shapes.find(shape => containsPoint(shape, point));
  const place = find(map.places);
  const area = find(map.striped);
  // A region with figures of its own can lie in a disputed area, or partly
  return place ? { shape: place, area } : { shape: area || find(map.others) || null };
}

// Seen from right above the point, an odd number of sides cross the way out of the shape
function containsPoint({ cap, lines }, [x, y, z]) {
  if (cap.x * x + cap.y * y + cap.z * z < Math.cos(cap.radius)) return false;
  const [ex, ey] = normalize3([-y, x, 0]);
  const [nx, ny, nz] = [-z * ey, z * ex, x * ey - y * ex];
  let isInside = false;
  lines.forEach(line => {
    const last = line.length - 3;
    let [ax, ay] = [line[last] * ex + line[last + 1] * ey, line[last] * nx + line[last + 1] * ny + line[last + 2] * nz];
    for (let i = 0; i < line.length; i += 3) {
      const bx = line[i] * ex + line[i + 1] * ey;
      const by = line[i] * nx + line[i + 1] * ny + line[i + 2] * nz;
      if ((ay > 0) !== (by > 0) && ax + ((bx - ax) * ay) / (ay - by) > 0) isInside = !isInside;
      [ax, ay] = [bx, by];
    }
  });
  return isInside;
}

// The place whose coast is nearest to a point, among those too small to be hit: { shape, distance } or null
function smallPlaceNear(x, y, { size, reach }) {
  let best = dotNear(x, y, reach);
  const view = currentView();
  const { right: [rx, ry], up: [ux, uy, uz], cx, cy, k } = view;
  const distanceTo = (px, py, pz) => Math.hypot(cx + k * (px * rx + py * ry) - x, cy - k * (px * ux + py * uy + pz * uz) - y);
  currentMap().places.forEach(shape => {
    const { cap, lines } = shape;
    const radius = Math.sin(cap.radius) * k;
    if (radius * 2 > size || visibility(cap, view) !== IN_FRONT || !hasAnyData(shape.id)) return;
    if (distanceTo(cap.x, cap.y, cap.z) > radius + reach) return;
    lines.forEach(line => {
      for (let i = 0; i < line.length; i += 3) {
        const distance = distanceTo(line[i], line[i + 1], line[i + 2]);
        if (distance < reach && (!best || distance < best.distance)) best = { shape, distance };
      }
    });
  });
  return best;
}
