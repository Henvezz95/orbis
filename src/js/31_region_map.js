// =========================================================================
// REGION MAPS — detailed shapes of regions, drawn fast enough to rotate on a phone:
//     - shapes behind the globe or outside the screen are skipped
//     - while the globe is small, shapes have fewer points
//     - shapes entirely on the near side are projected here, without d3's clipping
// =========================================================================
const NOT_COVERED_FILL = "#e6e8e2";
// 0.12 degrees is one pixel on a globe with a radius of 480
const COARSE_TOLERANCE = 0.12;
const COARSE_BELOW = 480;

// ---- Fewer points ----
// The points of a line that stray from a straight one by more than the tolerance (Douglas-Peucker)
function simplifyLine(line, tolerance) {
  const shrink = Math.cos(line[0][1] * DEG); // a degree of longitude is shorter far from the equator
  const keep = new Set([0, line.length - 1]);
  const spans = [[0, line.length - 1]];
  while (spans.length) {
    const [from, to] = spans.pop();
    const [ax, ay] = [line[from][0] * shrink, line[from][1]];
    const [bx, by] = [line[to][0] * shrink - ax, line[to][1] - ay];
    const length2 = bx * bx + by * by;
    let farthest = -1;
    let distance = tolerance;
    for (let i = from + 1; i < to; i++) {
      const [px, py] = [line[i][0] * shrink - ax, line[i][1] - ay];
      const along = length2 ? Math.max(0, Math.min(1, (px * bx + py * by) / length2)) : 0;
      const d = Math.hypot(px - along * bx, py - along * by);
      if (d > distance) [distance, farthest] = [d, i];
    }
    if (farthest > 0) {
      keep.add(farthest);
      spans.push([from, farthest], [farthest, to]);
    }
  }
  return line.filter((_, i) => keep.has(i));
}

// The same topology with simpler lines; neighbours share them, so no gaps open between shapes
function simplifyTopology(topology) {
  const decode = topojson.transform(topology.transform);
  return { ...topology, transform: null, arcs: topology.arcs.map(arc => simplifyLine(arc.map(decode), COARSE_TOLERANCE)) };
}

const polygonsOf = geometry => (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates);
const outlineOf = ({ geometry }) => polygonsOf(geometry).flatMap(rings => rings[0]);

// Polygons that nearly vanish when simplified keep all their points
function coarseGeometry(detailed, simplified) {
  const area = coordinates => d3.geoArea({ type: "Polygon", coordinates });
  const simple = polygonsOf(simplified);
  return {
    type: "MultiPolygon",
    coordinates: polygonsOf(detailed).map((polygon, i) => (Math.abs(area(simple[i]) / area(polygon) - 1) < 0.4 ? simple[i] : polygon))
  };
}

// ---- Shapes ready to be drawn: { geometry, closed, cap, lines } ----
// cap is a circle around the shape, lines are its points as unit vectors: [x, y, z, x, y, z, ...]
function drawable(geometry, closed) {
  const lines = closed ? polygonsOf(geometry).flat() : geometry.coordinates;
  const centre = d3.geoCentroid({ type: "MultiPoint", coordinates: lines.flat() });
  return {
    geometry,
    closed,
    cap: { centre, radius: d3.max(lines.flat(), p => d3.geoDistance(p, centre)) },
    lines: lines.map(line => Float64Array.from(line.flatMap(([lon, lat]) => {
      const c = Math.cos(lat * DEG);
      return [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)];
    })))
  };
}

// What the projection currently shows: its middle, how far it reaches, and its axes
function currentView() {
  const [cx, cy] = projection.translate();
  const { clientWidth, clientHeight } = svg.node();
  const corner = Math.max(...[0, clientWidth].flatMap(x => [0, clientHeight].map(y => Math.hypot(x - cx, y - cy))));
  const [lon, lat] = projection.rotate().map(angle => -angle);
  const [sinLon, cosLon, sinLat, cosLat] = [Math.sin(lon * DEG), Math.cos(lon * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG)];
  const k = projection.scale();
  return {
    middle: [lon, lat],
    reach: Math.asin(Math.min(1, corner / k)),
    cx, cy, k,
    right: [-sinLon, cosLon, 0],
    up: [-sinLat * cosLon, -sinLat * sinLon, cosLat]
  };
}

// The path of a shape, or "" when it is out of view
function pathOf(shape, view) {
  const distance = d3.geoDistance(shape.cap.centre, view.middle);
  if (distance > view.reach + shape.cap.radius) return "";
  if (distance + shape.cap.radius > Math.PI / 2 - 0.01) return pathGen(shape.geometry) || ""; // crosses the edge of the globe
  const { cx, cy, k, right: [rx, ry], up: [ux, uy, uz] } = view;
  let path = "";
  shape.lines.forEach(line => {
    for (let i = 0; i < line.length; i += 3) {
      const x = cx + k * (line[i] * rx + line[i + 1] * ry);
      const y = cy - k * (line[i] * ux + line[i + 1] * uy + line[i + 2] * uz);
      path += `${i ? "L" : "M"}${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
    }
    if (shape.closed) path += "Z";
  });
  return path;
}

// ---- The map of a list, in its own layer ----
// Returns { places: the regions' paths, features, show(on), draw() }
function drawRegionMap(map) {
  // One topology for both kinds of shapes, or one each
  const topologyOf = name => (map.objects ? map : map[name]);
  const twoVersions = name => [topologyOf(name), simplifyTopology(topologyOf(name))];
  const shapes = name => {
    const [detailed, simplified] = twoVersions(name).map(t => topojson.feature(t, t.objects[name]).features);
    return detailed.map((f, i) => ({
      ...f,
      properties: { ...f.properties, iso3: f.id, displayName: countryNames.get(f.id) || f.properties.name },
      versions: [drawable(f.geometry, true), drawable(coarseGeometry(f.geometry, simplified[i].geometry), true)]
    }));
  };
  const layer = globeG.append("g").attr("class", "region-map").style("display", "none");
  const add = (features, className) => layer.append("g").selectAll("path").data(features).enter().append("path")
    .attr("class", className)
    .on("pointermove", showTooltip)
    .on("pointerleave", () => {
      lastHover = null;
      tooltipEl.style.display = "none";
    });

  const neighbours = shapes("neighbours");
  const neighbourPaths = add(neighbours, "neighbour-path").attr("fill", NOT_COVERED_FILL);
  const features = shapes("regions");
  features.forEach(f => countryAnchor.set(f.id, mainLandmassCentroid(f)));
  const places = add(features, "country-path region-path").on("click", (event, d) => pickPlace(event, d.id));

  // National borders stand out from the borders between regions
  const borders = twoVersions("regions").map(t =>
    topojson.mesh(t, t.objects.regions, (a, b) => a !== b && a.properties.country !== b.properties.country)
      .coordinates.map(line => drawable({ type: "MultiLineString", coordinates: [line] }, false)));
  const borderPath = layer.append("path").attr("class", "national-border");

  // The coarse world map stays visible only where the detailed one has no shape
  const detailed = new Set([...features.map(f => regionCode3(f.properties.country)), ...neighbours.map(f => f.id)]);
  const coarseCountries = countriesG.selectAll("path.country-path").filter(d => !detailed.has(d.properties.iso3));

  return {
    places,
    features,
    show(on) {
      layer.style("display", on ? null : "none");
      if (on) coarseCountries.style("display", null);
    },
    draw() {
      const view = currentView();
      const version = projection.scale() < COARSE_BELOW ? 1 : 0;
      [neighbourPaths, places].forEach(paths => paths.attr("d", d => pathOf(d.versions[version], view) || null));
      borderPath.attr("d", borders[version].map(line => pathOf(line, view)).join(""));
      coarseCountries.attr("d", pathGen);
    }
  };
}
const regionCode3 = country => (country === "XK" ? "XKX" : country);
