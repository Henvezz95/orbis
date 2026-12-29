// =========================================================================
// VIEW STATE IN THE ADDRESS (#hash) — restored on load; "Copy link"
//      m metric (its list of places follows) · g GDP measure · y year · w windows
//      (countries, ";" between windows) · b bubble chart · k rankings ·
//      d docked windows (12) · r globe lon,lat,zoom · ev events flags · arcs
// =========================================================================
// "only" is a single chart window, or null for the map alone; without it, everything on the page
function serializeView(only) {
  const isPart = only !== undefined;
  const [charts, tools] = [openWindows, toolWindows].map(all => Array.from(all.values()).filter(st => !isPart || st === only));
  const parts = [];
  const put = (k, v) => parts.push(`${k}=${encodeURIComponent(String(v)).replace(/%2C/g, ",").replace(/%3B/g, ";").replace(/%3A/g, ":")}`);
  put("m", ((only && only.metric) || activeMetric).key);
  if (gdpMeasure !== "nominal") put("g", gdpMeasure);
  if (viewYear !== null) put("y", viewYear);
  put("w", charts.map(st => st.countries.join(",")).join(";"));
  const winModes = charts.map(st => (st.modes[st.metric.key] ? chartModeOf(st) : ""));
  if (winModes.some(Boolean)) put("wm", winModes.join(","));
  tools.forEach(st => {
    if (st.kind === "bubble") put("b", [st.yKey, st.xKey, st.xLog ? 1 : 0, st.yLog ? 1 : 0, st.trend ? 1 : 0, ...(st.weighted ? [1] : [])].join(","));
    if (st.kind === "rank") {
      put("k", st.mode);
      if (st.regionFilter >= 0 || st.minPop > 0) put("kf", `${st.regionFilter},${st.minPop}`);
    }
    if (st.kind === "dist") put("dist", "1");
  });
  if (!isPart && serializeDocks()) put("d", serializeDocks());
  const [lon, lat] = projection.rotate();
  const normLon = ((lon % 360) + 540) % 360 - 180;
  put("r", `${normLon.toFixed(1)},${lat.toFixed(1)},${(projection.scale() / baseScale).toFixed(2)}`);
  if (mapMode === "flat") put("proj", "flat");
  if (!eventsGlobal || !eventsLocal) put("ev", `${eventsGlobal ? 1 : 0}${eventsLocal ? 1 : 0}`);
  if (!arcsEnabled) put("arcs", 0);
  if (!isPart && document.body.classList.contains("embed")) put("embed", "1");
  return parts.join("&");
}

function parseHashString(raw) {
  const h = (raw || "").replace(/^#/, "");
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

function parseViewHash() {
  return parseHashString(location.hash);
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
    if (level.isRegions || (await loadGdpMeasure(v.g))) gdpMeasure = v.g;
    syncMeasureButtons();
  }
  if (v.proj === "flat") setMapMode("flat");
  if (v.embed === "1") enableEmbedMode();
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
  const wanted = v.m;
  if (!INDICATOR_BY_KEY.has(wanted) || (v.b && v.b.split(",").slice(0, 2).some(k => !INDICATOR_BY_KEY.has(k)))) {
    try { await ensureCatalogue(); } catch (_) { /* continue with built-in */ }
  }
  const resolvedWanted = INDICATOR_BY_KEY.has(wanted) ? wanted : level.metrics[0].key;
  const year = v.y && /^\d{4}$/.test(v.y) ? +v.y : null;
  setMetric(METRIC_BY_KEY.get(resolvedWanted) || level.metrics[0]);
  if (year !== null) setViewYear(year);

  const winModes = (v.wm || "").split(",");
  (v.w || "").split(";").filter(Boolean).forEach((set, i) => {
    const countries = set.split(",").filter(c => countryNames.has(c) && hasAnyData(c));
    if (countries.length) {
      const st = createWindow(countries, computePopupPosition(i === 0 ? "left" : i === 1 ? "right" : null));
      if (winModes[i]) {
        st.modes[st.metric.key] = winModes[i];
        renderPopup(st, false);
      }
    }
  });
  restoreDocks(v.d);
  if (phone.on) showFirstCard();
  redrawGlobe();

  // Then whatever may need a download, unless the user has moved on in the meantime
  const levelId = level.id;
  if (resolvedWanted !== activeMetric.key && (await showIndicator(resolvedWanted)) && year !== null) setViewYear(year);
  if (v.b) {
    const [yKey, xKey, xl, yl, trend, weighted] = v.b.split(",");
    if ([yKey, xKey].every(key => INDICATOR_BY_KEY.has(key) && INDICATOR_BY_KEY.get(key).level === levelId)) {
      const loaded = [await loadWithNotice(yKey), await loadWithNotice(xKey)];
      if (loaded.every(Boolean) && level.id === levelId) {
        openBubbleChart({ yKey, xKey, xLog: xl === "1", yLog: yl === "1", trend: trend !== "0", weighted: weighted === "1" });
      }
    }
  }
  if ((v.k === "top" || v.k === "bottom") && level.id === levelId) {
    const [rf, mp] = (v.kf || "-1,0").split(",").map(Number);
    openRankings({ mode: v.k, regionFilter: Number.isFinite(rf) ? rf : -1, minPop: Number.isFinite(mp) ? mp : 0 });
  }
  if (v.dist === "1" && level.id === levelId) openDistribution();
  if (toolWindows.size && level.id === levelId) restoreDocks(v.d);
  if (phone.on && toolWindows.size) showFirstCard();
}

// Changing the list of places adds a step to the browser history, so the Back button
// (or gesture) returns to the previous one
function rememberPlace() {
  writeViewHash();
  if (!hashWritable || lesson) return; // the "back" button does not lead into a lesson
  lastHash = null;
  history.pushState(null, "", location.href);
}
window.addEventListener("popstate", () => {
  const v = parseViewHash();
  setLevel(v ? levelOfKey(v.m) : "countries", { fromHistory: true });
});

async function copyViewLink() {
  writeViewHash();
  const ok = await copyText(location.href);
  showToast(ok ? "Link copied: it reopens this exact view" : "Couldn’t copy: the link is in the address bar");
}

// A link to a single chart, or to the map alone (null): with the menu of the device on phones, else copied
const canShareLinks = () => phone.on && !!navigator.share;
async function sharePart(st) {
  const url = `${location.href.split(/[?#]/)[0]}#${serializeView(st)}`;
  if (canShareLinks()) {
    try {
      await navigator.share({ title: `${st ? chartTitle(st) : activeMetric.label} — ${BRAND}`, url });
      return;
    } catch (e) {
      if (e.name === "AbortError") return; // closed without choosing
    }
  }
  const ok = await copyText(url);
  showToast(ok ? `Link copied: it opens only this ${st ? "chart" : "map"}` : "Couldn’t copy the link in this browser");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (__) { /* not copied */ }
    ta.remove();
    return ok;
  }
}
