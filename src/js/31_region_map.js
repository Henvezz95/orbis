// =========================================================================
// BORDERS AND REGION MAPS — for the globe, see 07_globe_canvas.js
// =========================================================================
const NOT_COVERED_FILL = "#e6e8e2";

const outlineOf = ({ geometry }) => polygonsOf(geometry).flatMap(rings => rings[0]);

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
  const parts = filter => borderMesh(BUNDLE.worldMap, ["countries", "disputed"], filter);
  return [
    { parts: parts((a, b) => (isShown(a.id) || isShown(b.id)) && isAgreed(a, b)), color, width: 0.55 },
    { parts: parts((a, b) => isShown(b.id) && !isAgreed(a, b)), color, ...DISPUTED_BORDER }
  ];
}

// The areas whose status is not agreed. They have no colour, unless the source has figures for
// just this area: then the region under it (one of "places") is coloured.
const STRIPED_FILL = "#eef0ea";
function stripedAreas(topology, places = new Set()) {
  return topojson.feature(topology, topology.objects.disputed).features.map(f => {
    const { name, claim, region } = BUNDLE.disputed[f.id];
    return { id: f.id, name, claim, fill: places.has(region) ? null : STRIPED_FILL, ...drawableShape(f.geometry) };
  });
}

// ---- The map of a list: { places, others, striped, dots, lines, features }, see 07_globe_canvas.js ----
function buildRegionMap(map) {
  // One topology for all kinds of shapes, or one for the regions and one for the rest
  const topologies = map.objects ? [[map, ["regions", "neighbours", "disputed"]]] : [[map.regions, ["regions"]], [map.neighbours, ["neighbours", "disputed"]]];
  const topologyOf = kind => topologies.find(([, kinds]) => kinds.includes(kind))[0];
  const load = (kind, isPlace) => {
    const { features } = topojson.feature(topologyOf(kind), topologyOf(kind).objects[kind]);
    const shapes = features.map(f => ({
      id: f.id,
      name: countryNames.get(f.id) || f.properties.name,
      isPlace,
      fill: NOT_COVERED_FILL,
      ...drawableShape(f.geometry)
    }));
    return { features, shapes };
  };
  const borders = (filter, style) => ({ parts: topologies.flatMap(([topology, kinds]) => borderMesh(topology, kinds, filter)), ...style });

  const neighbours = load("neighbours", false);
  const regions = load("regions", true);
  regions.features.forEach(f => countryAnchor.set(f.id, mainLandmassCentroid(f)));
  const striped = stripedAreas(topologyOf("disputed"), new Set(regions.features.map(f => f.id)));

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
