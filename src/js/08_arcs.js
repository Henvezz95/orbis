// =========================================================================
// 3D ARCS — country on the globe -> its chart window (or comparison row)
//     Each arc follows the great circle from the country toward the window while
//     gaining altitude, i.e. it is the orthographic projection of a real 3D curve
//     that lifts off the sphere. Parts hidden behind the globe are drawn faint,
//     a ground "shadow" is traced on the surface, and the arc then eases into
//     the window edge.
// =========================================================================
const arcsSvg = d3.select("#arcs-svg");
const countryAnchor = new Map(); // iso3 -> [lon, lat] of the country's main landmass
let arcsEnabled = true;
let arcsQueued = false;

function scheduleArcs() {
  if (arcsQueued) return;
  arcsQueued = true;
  requestAnimationFrame(() => {
    arcsQueued = false;
    updateArcs();
  });
}

// Centroid of the largest polygon (keeps France on Europe, the US on the mainland)
function mainLandmassCentroid(feature) {
  const geom = feature.geometry;
  if (geom && geom.type === "MultiPolygon") {
    let best = null;
    let bestArea = -1;
    geom.coordinates.forEach(coords => {
      const poly = { type: "Polygon", coordinates: coords };
      const area = d3.geoArea(poly);
      if (area > bestArea) {
        bestArea = area;
        best = poly;
      }
    });
    return d3.geoCentroid(best);
  }
  return d3.geoCentroid(feature);
}

// Unit vector in view space: x right, y down, z toward the viewer (z > 0 = visible)
function viewVector(lonlat, rotate) {
  const [l, p] = rotate(lonlat);
  const lr = l * DEG;
  const pr = p * DEG;
  return [Math.cos(pr) * Math.sin(lr), -Math.sin(pr), Math.cos(pr) * Math.cos(lr)];
}

function normalize3(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

function slerp(a, b, t, omega) {
  if (omega < 1e-4) {
    return normalize3([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  const s = Math.sin(omega);
  const w1 = Math.sin((1 - t) * omega) / s;
  const w2 = Math.sin(t * omega) / s;
  return [a[0] * w1 + b[0] * w2, a[1] * w1 + b[1] * w2, a[2] * w1 + b[2] * w2];
}

function computeArc(lonlat, anchor, edge, rotate, cx, cy, R) {
  let p = viewVector(lonlat, rotate);
  const ax = (anchor[0] - cx) / R;
  const ay = (anchor[1] - cy) / R;
  const ad = Math.hypot(ax, ay) || 1e-6;

  // Where the arc heads on the sphere: the limb point facing the window, or the
  // front-surface point under the window when the window overlaps the globe
  const q = ad >= 1
    ? [ax / ad, ay / ad, 0]
    : normalize3([ax, ay, Math.sqrt(Math.max(0, 1 - ad * ad))]);
  let dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  if (dot < -0.9999) { // antipodal: nudge to get a defined great circle
    p = normalize3([p[0] + 0.02, p[1] + 0.02, p[2]]);
    dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  }
  const omega = Math.acos(Math.max(-1, Math.min(1, dot)));
  // Altitude (in globe radii) reached at the end; lower when zoomed in, so arcs stay on screen
  const peak = (0.06 + 0.26 * (omega / Math.PI)) * Math.min(1, baseScale / R);

  const N = 44;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const u = slerp(p, q, t, omega);
    const r = 1 + peak * Math.sin((t * Math.PI) / 2);
    const rho = r * Math.hypot(u[0], u[1]);
    pts.push({
      x: cx + R * r * u[0],
      y: cy + R * r * u[1],
      vis: u[2] >= 0 || rho > 1, // occluded only if behind the sphere AND inside its disc
      sx: cx + R * u[0],
      sy: cy + R * u[1],
      svis: u[2] > 0
    });
  }

  // Path strings for runs of visible / hidden samples
  function runs(test, xk, yk) {
    let d = "";
    let prevIn = false;
    pts.forEach((pt, i) => {
      if (test(pt)) {
        if (!prevIn && i > 0 && xk === "x") {
          // start hidden runs and visible runs at the boundary sample for continuity
          d += `M${pts[i - 1][xk].toFixed(1)},${pts[i - 1][yk].toFixed(1)}L${pt[xk].toFixed(1)},${pt[yk].toFixed(1)}`;
        } else {
          d += `${prevIn ? "L" : "M"}${pt[xk].toFixed(1)},${pt[yk].toFixed(1)}`;
        }
        prevIn = true;
      } else {
        prevIn = false;
      }
    });
    return d;
  }

  // Tail: continue the arc's direction, then enter the window at a right angle to its edge
  const E = pts[N];
  const Pm = pts[N - 3];
  let tx = E.x - Pm.x;
  let ty = E.y - Pm.y;
  let tl = Math.hypot(tx, ty);
  if (tl < 0.5) {
    tx = E.x - cx;
    ty = E.y - cy;
    tl = Math.hypot(tx, ty) || 1;
  }
  tx /= tl;
  ty /= tl;
  const dist = Math.hypot(anchor[0] - E.x, anchor[1] - E.y);
  const k = Math.max(Math.min(24, dist * 0.6), dist * 0.42);
  const tail = `C${(E.x + tx * k).toFixed(1)},${(E.y + ty * k).toFixed(1)} ` +
    `${(anchor[0] + edge[0] * k).toFixed(1)},${(anchor[1] + edge[1] * k).toFixed(1)} ` +
    `${anchor[0].toFixed(1)},${anchor[1].toFixed(1)}`;

  return {
    lineD: runs(pt => pt.vis, "x", "y") + tail,
    hiddenD: runs(pt => !pt.vis, "x", "y"),
    shadowD: runs(pt => pt.svis, "sx", "sy"),
    origin: [pts[0].sx, pts[0].sy],
    originVisible: p[2] > 0,
    end: anchor
  };
}

function updateArcs() {
  if (!arcsEnabled || !countryAnchor.size || !openWindows.size) {
    arcsSvg.selectAll("g.arc").remove();
    return;
  }
  const sr = stageEl.getBoundingClientRect();
  const [cx, cy] = projection.translate();
  const R = projection.scale();
  const rotate = d3.geoRotation(projection.rotate());

  // Read phase: window / row geometry
  const jobs = [];
  if (phone.on) jobs.push(...sheetArcJobs(sr));
  else openWindows.forEach(state => {
    const wr = state.el.getBoundingClientRect();
    const winCx = wr.left + wr.width / 2 - sr.left;
    const useLeftEdge = winCx > cx; // window right of the globe -> connect to its left edge
    const edgeX = (useLeftEdge ? wr.left : wr.right) - sr.left;
    const multi = state.countries.length > 1;
    const headRect = multi ? null : state.headerEl.getBoundingClientRect();
    const z = +state.el.style.zIndex || 0;
    // A docked window right above or below the globe is reached through that side
    const isAcross = state.dock && wr.left - sr.left < cx - 20 && wr.right - sr.left > cx + 20;
    if (isAcross && wr.top - sr.top < cy && wr.bottom - sr.top > cy) return; // it covers the globe
    const isAbove = wr.top - sr.top < cy;
    const spread = i => Math.max(wr.left - sr.left + 20, Math.min(wr.right - sr.left - 20, cx + (i - (state.countries.length - 1) / 2) * 34));
    state.countries.forEach((iso3, i) => {
      const ll = countryAnchor.get(iso3);
      if (!ll) return;
      const rowEl = multi ? state.rowEls.get(iso3) : null;
      const rr = multi ? (rowEl ? rowEl.getBoundingClientRect() : null) : headRect;
      if (!rr || !rr.height) return;
      jobs.push({
        key: `${state.id}:${iso3}`,
        ll,
        color: seriesColor(state, iso3),
        anchor: isAcross ? [spread(i), (isAbove ? wr.bottom : wr.top) - sr.top] : [edgeX, rr.top + rr.height / 2 - sr.top],
        edge: isAcross ? [0, isAbove ? 1 : -1] : [useLeftEdge ? -1 : 1, 0],
        dim: !!state.highlight && state.highlight !== iso3,
        order: z * 2 + (state.highlight === iso3 ? 1 : 0)
      });
    });
  });
  jobs.sort((a, b) => a.order - b.order);
  jobs.forEach(j => {
    if (mapMode === "flat") {
      const origin = flatProjection(j.ll);
      if (!origin) return;
      const dist = Math.hypot(j.anchor[0] - origin[0], j.anchor[1] - origin[1]);
      const k = Math.max(24, dist * 0.35);
      const lineD = `M${origin[0].toFixed(1)},${origin[1].toFixed(1)}C${origin[0].toFixed(1)},${(origin[1] - Math.min(30, k * 0.3)).toFixed(1)} ${(j.anchor[0] + j.edge[0] * k).toFixed(1)},${(j.anchor[1] + j.edge[1] * k).toFixed(1)} ${j.anchor[0].toFixed(1)},${j.anchor[1].toFixed(1)}`;
      Object.assign(j, { lineD, hiddenD: "", shadowD: "", origin, originVisible: true, end: j.anchor });
    } else {
      Object.assign(j, computeArc(j.ll, j.anchor, j.edge, rotate, cx, cy, R));
    }
  });
  const drawn = jobs.filter(j => j.lineD);

  // Write phase
  const sel = arcsSvg.selectAll("g.arc").data(drawn, d => d.key);
  sel.exit().remove();
  const enter = sel.enter().append("g").attr("class", "arc");
  ["arc-shadow", "arc-hidden", "arc-halo", "arc-line", "arc-flow"].forEach(c => enter.append("path").attr("class", c));
  enter.append("circle").attr("class", "arc-origin").attr("r", 4.2);
  enter.append("circle").attr("class", "arc-end").attr("r", 3.4);

  const all = enter.merge(sel).order();
  all.style("opacity", d => (d.dim ? 0.15 : 1));
  all.select(".arc-shadow").attr("d", d => d.shadowD || null).attr("stroke", d => d.color);
  all.select(".arc-hidden").attr("d", d => d.hiddenD || null).attr("stroke", d => d.color);
  all.select(".arc-halo").attr("d", d => d.lineD);
  all.select(".arc-line").attr("d", d => d.lineD).attr("stroke", d => d.color);
  all.select(".arc-flow").attr("d", d => d.lineD);
  all.select(".arc-origin")
    .attr("cx", d => d.origin[0]).attr("cy", d => d.origin[1])
    .attr("fill", d => d.color)
    .style("display", d => (d.originVisible ? null : "none"));
  all.select(".arc-end")
    .attr("cx", d => d.end[0]).attr("cy", d => d.end[1])
    .attr("fill", d => d.color);
}

function setArcs(on) {
  arcsEnabled = on;
  arcsBox.checked = on;
  updateArcs();
}
