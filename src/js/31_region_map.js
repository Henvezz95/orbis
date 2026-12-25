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

// ---- Borders ----
// The meshes of several kinds of shapes together, so that a filter (a, b) can compare what is on
// either side of a line; along coasts a and b are the same shape. Disputed areas come last.
function borderMesh(topology, kinds, filter) {
  const geometries = kinds.flatMap(kind => topology.objects[kind].geometries.map(g => ({ ...g, kind })));
  return drawableLines(topojson.mesh(topology, { type: "GeometryCollection", geometries }, filter));
}
const isAgreed = (a, b) => a === b || b.kind !== "disputed";
const DISPUTED_BORDER = { width: 0.9, dash: [3, 2.5] };

function worldBorders(isShown, color) {
  const lines = filter => {
    const mesh = borderMesh(BUNDLE.worldMap, ["countries", "disputed"], filter);
    return [mesh, mesh];
  };
  return [
    { versions: lines((a, b) => (isShown(a.id) || isShown(b.id)) && isAgreed(a, b)), color, width: 0.55 },
    { versions: lines((a, b) => isShown(b.id) && !isAgreed(a, b)), color, ...DISPUTED_BORDER }
  ];
}

// The areas whose status is not agreed. They have no colour, unless the source has figures for
// just this area: then the region under it (one of "places") is coloured.
const STRIPED_FILL = "#eef0ea";
function stripedAreas(topology, coarse = topology, places = new Set()) {
  const [detailed, simple] = [topology, coarse].map(t => topojson.feature(t, t.objects.disputed).features);
  return detailed.map((f, i) => {
    const { name, claim, region } = BUNDLE.disputed[f.id];
    const geometries = topology === coarse ? [f.geometry] : [f.geometry, coarseGeometry(f.geometry, simple[i].geometry)];
    return { id: f.id, name, claim, fill: places.has(region) ? null : STRIPED_FILL, ...shapeVersions(...geometries) };
  });
}

// ---- The map of a list: { places, others, striped, dots, lines, features }, see 07_globe_canvas.js ----
function buildRegionMap(map) {
  // One topology for all kinds of shapes, or one for the regions and one for the rest
  const topologies = (map.objects ? [[map, ["regions", "neighbours", "disputed"]]] : [[map.regions, ["regions"]], [map.neighbours, ["neighbours", "disputed"]]])
    .map(([topology, kinds]) => ({ versions: [topology, simplifyTopology(topology)], kinds }));
  const versionsOf = kind => topologies.find(({ kinds }) => kinds.includes(kind)).versions;
  const load = (kind, isPlace) => {
    const [detailed, coarse] = versionsOf(kind).map(t => topojson.feature(t, t.objects[kind]).features);
    const shapes = detailed.map((f, i) => ({
      id: f.id,
      name: countryNames.get(f.id) || f.properties.name,
      isPlace,
      fill: NOT_COVERED_FILL,
      ...shapeVersions(f.geometry, coarseGeometry(f.geometry, coarse[i].geometry))
    }));
    return { features: detailed, shapes };
  };
  const borders = (filter, style) => ({
    versions: [0, 1].map(v => topologies.flatMap(({ versions, kinds }) => borderMesh(versions[v], kinds, filter))), ...style
  });

  const neighbours = load("neighbours", false);
  const regions = load("regions", true);
  regions.features.forEach(f => countryAnchor.set(f.id, mainLandmassCentroid(f)));
  const striped = stripedAreas(...versionsOf("disputed"), new Set(regions.features.map(f => f.id)));

  // The world map is used only where this one has no shape
  const detailed = new Set([...regions.features.map(f => regionCode3(f.properties.country)), ...neighbours.features.map(f => f.id), ...striped.map(s => s.id)]);
  const isMissing = shape => !detailed.has(shape.id);

  return {
    features: regions.features,
    places: regions.shapes,
    others: [
      ...worldMap.places.filter(isMissing).map(shape => ({ ...shape, isPlace: false, fill: NOT_COVERED_FILL, outline: null })),
      ...neighbours.shapes
    ],
    striped: [...worldMap.striped.filter(isMissing), ...striped],
    dots: [],
    lines: [
      ...worldBorders(id => !detailed.has(id), "#8b929a"),
      borders((a, b) => b.kind === "neighbours" || (b.kind === "disputed" && a === b), { color: "#8b929a", width: 0.5 }),
      borders((a, b) => a.kind === "regions" && isAgreed(a, b), { color: "rgba(42, 47, 54, 0.7)", width: 0.45 }),
      // National borders stand out from the borders between regions
      borders((a, b) => a.kind === "regions" && b.kind === "regions" && a.properties.country !== b.properties.country, { color: "#1f242b", width: 1.3 }),
      borders((a, b) => !isAgreed(a, b), { color: "#2a2f36", ...DISPUTED_BORDER })
    ]
  };
}
const regionCode3 = country => (country === "XK" ? "XKX" : country);
