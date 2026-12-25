// =========================================================================
// REGION MAPS — detailed shapes of regions for the globe (07_globe_canvas.js), and a
//     version with fewer points for when the globe is small
// =========================================================================
const NOT_COVERED_FILL = "#e6e8e2";
const COARSE_TOLERANCE = 0.12; // degrees, see COARSE_BELOW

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

// ---- The map of a list: { places, others, dots, lines, features }, see 07_globe_canvas.js ----
function buildRegionMap(map) {
  // One topology for both kinds of shapes, or one each
  const topologyOf = name => (map.objects ? map : map[name]);
  const simplified = new Map(); // topology -> the simpler one
  const twoVersions = name => {
    const topology = topologyOf(name);
    if (!simplified.has(topology)) simplified.set(topology, simplifyTopology(topology));
    return [topology, simplified.get(topology)];
  };
  const load = (name, isPlace) => {
    const [detailed, coarse] = twoVersions(name).map(t => topojson.feature(t, t.objects[name]).features);
    const shapes = detailed.map((f, i) => ({
      id: f.id,
      name: countryNames.get(f.id) || f.properties.name,
      isPlace,
      fill: NOT_COVERED_FILL,
      ...shapeVersions(f.geometry, coarseGeometry(f.geometry, coarse[i].geometry))
    }));
    return { features: detailed, shapes };
  };
  const borders = (name, filter, color, width) => ({
    versions: twoVersions(name).map(t => drawableLines(topojson.mesh(t, t.objects[name], filter))), color, width
  });

  const neighbours = load("neighbours", false);
  const regions = load("regions", true);
  regions.features.forEach(f => countryAnchor.set(f.id, mainLandmassCentroid(f)));

  // The coarse world map is used only where the detailed one has no shape
  const detailed = new Set([...regions.features.map(f => regionCode3(f.properties.country)), ...neighbours.features.map(f => f.id)]);
  const rest = worldMap.places.filter(shape => !detailed.has(shape.id))
    .map(shape => ({ ...shape, isPlace: false, fill: NOT_COVERED_FILL, outline: null }));

  return {
    features: regions.features,
    places: regions.shapes,
    others: [...rest, ...neighbours.shapes],
    dots: [],
    lines: [
      { versions: [0, 1].map(v => rest.map(shape => shape.versions[v])), color: "#8b929a", width: 0.55 },
      borders("neighbours", undefined, "#8b929a", 0.5),
      borders("regions", undefined, "rgba(42, 47, 54, 0.7)", 0.45),
      // National borders stand out from the borders between regions
      borders("regions", (a, b) => a !== b && a.properties.country !== b.properties.country, "#1f242b", 1.3)
    ]
  };
}
const regionCode3 = country => (country === "XK" ? "XKX" : country);
