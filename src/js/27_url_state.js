// =========================================================================
// VIEW STATE IN THE ADDRESS (#hash) — restored on load; "Copy link"
//      m metric (its list of places follows) · g GDP measure · y year · w windows
//      (countries, ";" between windows) · b bubble chart · k rankings ·
//      d docked windows (12) · r globe lon,lat,zoom · ev events flags · arcs
// =========================================================================
function serializeView() {
  const parts = [];
  const put = (k, v) => parts.push(`${k}=${encodeURIComponent(String(v)).replace(/%2C/g, ",").replace(/%3B/g, ";").replace(/%3A/g, ":")}`);
  put("m", activeMetric.key);
  if (gdpMeasure !== "nominal") put("g", gdpMeasure);
  if (viewYear !== null) put("y", viewYear);
  put("w", Array.from(openWindows.values()).map(st => st.countries.join(",")).join(";"));
  toolWindows.forEach(st => {
    if (st.kind === "bubble") put("b", [st.yKey, st.xKey, st.xLog ? 1 : 0, st.yLog ? 1 : 0, st.trend ? 1 : 0].join(","));
    if (st.kind === "rank") put("k", st.mode);
  });
  if (serializeDocks()) put("d", serializeDocks());
  const [lon, lat] = projection.rotate();
  const normLon = ((lon % 360) + 540) % 360 - 180;
  put("r", `${normLon.toFixed(1)},${lat.toFixed(1)},${(projection.scale() / baseScale).toFixed(2)}`);
  if (!eventsGlobal || !eventsLocal) put("ev", `${eventsGlobal ? 1 : 0}${eventsLocal ? 1 : 0}`);
  if (!arcsEnabled) put("arcs", 0);
  return parts.join("&");
}

function parseViewHash() {
  const h = location.hash.replace(/^#/, "");
  if (!h) return null;
  const out = {};
  h.split("&").forEach(kv => {
    const i = kv.indexOf("=");
    if (i > 0) {
      try {
        out[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
      } catch (_) {
        // ignore malformed pieces
      }
    }
  });
  return out.m ? out : null;
}

let lastHash = null;
let nextHash = null;
let hashWritable = true;
// Browsers are slow to change the address: not while the view is still changing
function writeWhenSettled() {
  const h = serializeView();
  if (h === nextHash) writeViewHash();
  nextHash = h;
}

function writeViewHash() {
  if (!hashWritable) return;
  const h = serializeView();
  if (h === lastHash) return;
  lastHash = h;
  try {
    history.replaceState(null, "", `#${h}`);
  } catch (_) {
    hashWritable = false; // e.g. sandboxed previews
  }
}

// Links made before December 2026 had a single "custom" indicator, with its code in "c"
function modernKeys(v) {
  const modern = key => currentKey(key === "custom" ? v.c || "population" : key);
  const out = { ...v, m: modern(v.m) };
  if (v.b) {
    const [yKey, xKey, ...options] = v.b.split(",");
    out.b = [modern(yKey), modern(xKey), ...options].join(",");
  }
  return out;
}

async function applyView(saved) {
  const v = modernKeys(saved);
  fitDefaultCharts();
  if (levelOfKey(v.m) !== level.id && !(await setLevel(levelOfKey(v.m), { restoring: true }))) {
    openDefaultWindows();
    return;
  }
  if (v.g && GDP_MEASURES.some(x => x.id === v.g)) {
    gdpMeasure = v.g;
    syncMeasureButtons();
  }
  if (v.ev && /^[01]{2}$/.test(v.ev)) {
    evGlobalBox.checked = eventsGlobal = v.ev[0] === "1";
    evLocalBox.checked = eventsLocal = v.ev[1] === "1";
  }
  if (v.arcs === "0") setArcs(false);
  if (v.r) {
    const [lon, lat, zoom] = v.r.split(",").map(Number);
    if ([lon, lat, zoom].every(Number.isFinite)) {
      projection.rotate([lon, Math.max(-85, Math.min(85, lat)), 0]);
      projection.scale(baseScale * Math.max(MIN_ZOOM, Math.min(level.maxZoom, zoom)));
    }
  }
  if (!v.r) projection.rotate(level.home.rotate).scale(baseScale * level.home.zoom);
  const wanted = INDICATOR_BY_KEY.has(v.m) ? v.m : level.metrics[0].key;
  const year = v.y && /^\d{4}$/.test(v.y) ? +v.y : null;
  setMetric(METRIC_BY_KEY.get(wanted) || level.metrics[0]);
  if (year !== null) setViewYear(year);

  (v.w || "").split(";").filter(Boolean).forEach((set, i) => {
    const countries = set.split(",").filter(c => countryNames.has(c) && hasAnyData(c));
    if (countries.length) createWindow(countries, computePopupPosition(i === 0 ? "left" : i === 1 ? "right" : null));
  });
  restoreDocks(v.d);
  if (phone.on) showFirstCard();
  redrawGlobe();

  // Then whatever may need a download, unless the user has moved on in the meantime
  const levelId = level.id;
  if (wanted !== activeMetric.key && (await showIndicator(wanted)) && year !== null) setViewYear(year);
  if (v.b) {
    const [yKey, xKey, xl, yl, trend] = v.b.split(",");
    if ([yKey, xKey].every(key => INDICATOR_BY_KEY.has(key) && INDICATOR_BY_KEY.get(key).level === levelId)) {
      const loaded = [await loadWithNotice(yKey), await loadWithNotice(xKey)];
      if (loaded.every(Boolean) && level.id === levelId) {
        openBubbleChart({ yKey, xKey, xLog: xl === "1", yLog: yl === "1", trend: trend !== "0" });
      }
    }
  }
  if ((v.k === "top" || v.k === "bottom") && level.id === levelId) openRankings({ mode: v.k });
  if (toolWindows.size && level.id === levelId) restoreDocks(v.d);
  if (phone.on && toolWindows.size) showFirstCard();
}

// Changing the list of places adds a step to the browser history, so the Back button
// (or gesture) returns to the previous one
function rememberPlace() {
  writeViewHash();
  if (!hashWritable) return;
  lastHash = null;
  history.pushState(null, "", location.href);
}
window.addEventListener("popstate", () => {
  const v = parseViewHash();
  setLevel(v ? levelOfKey(v.m) : "countries", { fromHistory: true });
});

async function copyViewLink() {
  writeViewHash();
  const url = location.href;
  let ok = false;
  try {
    await navigator.clipboard.writeText(url);
    ok = true;
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = url;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand("copy"); } catch (__) { ok = false; }
    ta.remove();
  }
  showToast(ok ? "Link copied: it reopens this exact view" : "Couldn't copy: the link is in the address bar");
}
