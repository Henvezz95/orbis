"""Assemble the app into dist/: one compact page (index.html), lazy-loaded data files, and a Service Worker.

Usage:
    python scripts/build.py            # build once
    python scripts/build.py --serve    # build, serve on localhost, rebuild on change

Files in src/css and src/js are joined in file-name order. All JS files share one
function scope, so the numeric prefix matters: a file may only use, at load time,
constants defined in earlier files.
"""
import argparse
import functools
import hashlib
import http.server
import json
import re
import shutil
import threading
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, DATA, SITE, DIST = ROOT / "src", ROOT / "data", ROOT / "site", ROOT / "dist"
SITE_URL = "https://henvezz95.github.io/orbis/"

# Only the lightweight core metrics come with each regional map; the rest download when chosen.
WORLD_REGIONS_INCLUDED = ("oe_gdp", "oe_gdppc", "oe_population")
EUROPE_INCLUDED = ("eu_gdp", "eu_population")

# Secondary GDP variants are fetched on demand when switching to Real or PPP.
GDP_VARIANT_FILES = {
    "real": ("gdp_real", "gdppc"),
    "ppp": ("gdp_ppp", "gdppc_ppp"),
}
EXTERNAL_METRICS = {key for keys in GDP_VARIANT_FILES.values() for key in keys}
MIN_POP_FOR_ANOMALIES = 500.0  # thousands, matching src/js/05_events.js


def minify_css(text: str) -> str:
    """Strip comments and redundant whitespace from CSS without changing semantics."""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s*([{}:;,>~])\s*", r"\1", text)
    return text.replace(";}", "}").strip()


def strip_js_comments(text: str) -> str:
    """Drop empty lines, indentation, single-line block banners, and full-line // comments.

    Never touches inline // inside strings, URLs, or regular expressions.
    """
    out = []
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("//") or (s.startswith("/*") and s.endswith("*/")):
            continue
        out.append(s)
    return "\n".join(out)


def join_sources(folder: Path, pattern: str, indent: int = 0) -> str:
    """Concatenate and compact source files in name order."""
    chunks = []
    is_css = pattern.endswith(".css")
    for path in sorted(folder.glob(pattern)):
        raw = path.read_text(encoding="utf-8")
        text = minify_css(raw) if is_css else strip_js_comments(raw)
        if text:
            chunks.append(text)
    sep = "" if is_css else "\n"
    joined = sep.join(chunks)
    if indent:
        pad = " " * indent
        joined = "\n".join(pad + line if line else "" for line in joined.splitlines())
    return joined


def load_json(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def write_json(path: Path, content: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(content, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def region_places() -> dict:
    """places: [id, name, country, other names], for search; regions in both lists appear once."""
    europe, world = load_json("regions.json"), load_json("world_regions.json")
    known = {(r["name"], r["country"]) for r in europe["regions"].values()}
    places = {}
    for level, regions in (("regions", europe["regions"]), ("oecd", world["regions"])):
        places[level] = [
            [code, r["name"], r["country"], *([r["alias"]] if r.get("alias") else [])]
            for code, r in regions.items()
            if level == "regions" or not (code in europe["regions"] or (r["name"], r["country"]) in known)
        ]
    return places


def region_meta() -> dict:
    """Lightweight metadata for the inline bundle (no per-region place names)."""
    europe, world = load_json("regions.json"), load_json("world_regions.json")
    all_places = region_places()
    lists = {}
    for level, regions, included in (
        ("regions", europe["regions"], list(EUROPE_INCLUDED)),
        ("oecd", world["regions"], list(WORLD_REGIONS_INCLUDED)),
    ):
        by_country = {}
        for _, _, country, *_ in all_places[level]:
            by_country[country] = by_country.get(country, 0) + 1
        by_country = {c: n for c, n in by_country.items() if n > 1}
        lists[level] = {
            "count": len(regions),
            "countries": len({r["country"] for r in regions.values()}),
            "included": included,
            "byCountry": by_country,
        }
    return lists


def imf_coverage() -> dict:
    """{indicator: [countries, first year, last year]}; the values are in files of their own."""
    return {key: [len(series), min(s[0] for s in series.values()), max(s[0] + len(s) - 2 for s in series.values())]
            for key, series in load_json("imf.json")["metrics"].items()}


def precompute_gdp_anomalies(indicators: dict) -> dict:
    """Precompute >=10% YoY real GDP/capita drops so gdppc need not stay embedded for crisis markers."""
    pop = indicators["metrics"].get("population", {})
    gdppc = indicators["metrics"].get("gdppc", {})
    out = {}
    for iso3, packed in gdppc.items():
        if iso3 == "WLD":
            continue
        pop_series = pop.get(iso3)
        if pop_series and pop_series[-1] is not None and pop_series[-1] < MIN_POP_FOR_ANOMALIES:
            continue
        first, *values = packed
        by_year = {first + i: v for i, v in enumerate(values) if v is not None}
        hits = []
        for year, val in sorted(by_year.items()):
            prev = by_year.get(year - 1)
            if prev is not None and prev > 0:
                change = val / prev - 1
                if change <= -0.10:
                    hits.append([year, round(abs(change * 100))])
        if hits:
            out[iso3] = hits
    return out


def build_bundle() -> dict:
    """Combine the core embedded indicators with compact metadata and hand-edited data files."""
    indicators = load_json("indicators.json")
    embedded_metrics = {k: v for k, v in indicators["metrics"].items() if k not in EXTERNAL_METRICS}
    return {
        "meta": indicators["meta"],
        "names": indicators["names"],
        "regions": indicators["regions"],
        "regionOf": indicators["regionOf"],
        "lastRecorded": indicators["lastRecorded"],
        "filled": indicators["filled"],
        "metrics": embedded_metrics,
        "gdpAnomalies": precompute_gdp_anomalies(indicators),
        "worldMap": load_json("world_map.json"),
        "disputed": {key: {k: area[k] for k in ("name", "claim", "region") if k in area}
                     for key, area in load_json("disputed_areas.json").items()},
        "events": load_json("events.json"),
        "replaced": load_json("imf.json")["replaced"],
        "regionLists": region_meta(),
        "groups": load_json("group_values.json")["groups"],
        "smallPlaces": load_json("small_places.json"),
        "notes": {**load_json("notes.json"), "worldBank": load_json("world_bank_notes.json")},
    }


def file_sizes() -> dict:
    """{file beside the page: bytes}, for the progress bar while it is downloaded."""
    return {path.relative_to(DIST).as_posix(): path.stat().st_size for path in sorted(DIST.rglob("*.json"))}


def write_gdp_variants() -> None:
    """Externalize Real and PPP GDP series into dist/metrics/{real,ppp}.json."""
    metrics = load_json("indicators.json")["metrics"]
    for name, keys in GDP_VARIANT_FILES.items():
        write_json(DIST / "metrics" / f"{name}.json", {key: metrics[key] for key in keys if key in metrics})


def write_catalogue() -> None:
    """Externalize searchable indicator metadata and regional place names into dist/catalogue.json."""
    indicators = load_json("indicators.json")
    write_json(DIST / "catalogue.json", {
        "wdi": indicators["wdi"],
        "owid": load_json("owid_catalogue.json"),
        "imf": imf_coverage(),
        "unGaps": list(load_json("un.json")["gaps"]),
        "regionPlaces": region_places(),
    })


def write_regions() -> None:
    """The lists of regions: compact initial map file plus one small file per extra indicator."""
    for filename, map_name, folder, included in (
        ("regions.json", "region_map.json", "regions", EUROPE_INCLUDED),
        ("world_regions.json", "world_region_map.json", "world-regions", WORLD_REGIONS_INCLUDED),
    ):
        data = load_json(filename)
        metrics, sources = data.pop("metrics"), data["meta"].pop("sources")
        out_name = "regions.json" if folder == "regions" else "world-regions.json"
        write_json(DIST / out_name, {
            **data,
            "meta": {**data["meta"], "sources": {key: sources[key] for key in included if key in sources}},
            "metrics": {key: metrics[key] for key in included if key in metrics},
            "map": load_json(map_name),
        })
        for key in metrics:
            if key not in included:
                write_json(DIST / folder / f"{key}.json", {"source": sources[key], "series": metrics[key]})


def write_imf_and_un() -> None:
    """One small file per indicator; the IMF's own service cannot be used from a web page."""
    imf, un = load_json("imf.json"), load_json("un.json")
    for folder, source, data in (("imf", imf["meta"]["gaps"], imf), ("un", un["meta"]["source"], un)):
        for key, series in data["gaps"].items():
            write_json(DIST / folder / f"{key}.json", {
                "source": source, "built": data["meta"]["built"], "series": {**series, **data.get("groups", {}).get(key, {})},
            })
    for key, series in imf["metrics"].items():
        write_json(DIST / "imf" / f"{key}.json", {
            "source": imf["meta"]["sources"][key], "built": imf["meta"]["built"], "series": {**series, **imf["groups"].get(key, {})},
        })


def write_groups() -> None:
    """Groups of countries: values of the built-in indicators, and how to combine the others."""
    values = load_json("group_values.json")
    del values["groups"]  # in the page
    write_json(DIST / "groups.json", {**values, **load_json("group_rules.json")})


def write_service_worker(page_html: str) -> None:
    """Emit a versioned Service Worker so repeat visits serve assets from local cache."""
    digest = hashlib.sha256()
    digest.update(page_html.encode("utf-8"))
    digest.update(json.dumps(file_sizes(), sort_keys=True).encode("utf-8"))
    version = digest.hexdigest()[:10]
    sw = f"""const CACHE = "orbis-{version}";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => {{
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("orbis-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
}});
self.addEventListener("fetch", event => {{
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/\\.(json|png|webmanifest)$/i.test(url.pathname)) {{
    event.respondWith(
      caches.open(CACHE).then(cache => cache.match(req).then(hit => {{
        if (hit) return hit;
        return fetch(req).then(resp => {{
          if (resp && resp.ok) cache.put(req, resp.clone());
          return resp;
        }});
      }}))
    );
    return;
  }}
  if (req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("index.html")) {{
    event.respondWith(
      caches.open(CACHE).then(cache => cache.match(req).then(hit => {{
        const net = fetch(req).then(resp => {{
          if (resp && resp.ok) cache.put(req, resp.clone());
          return resp;
        }}).catch(() => hit);
        return hit || net;
      }}))
    );
  }}
}});
"""
    (DIST / "sw.js").write_text(sw, encoding="utf-8")


def render_page() -> str:
    """After the files beside the page are written: it knows their sizes."""
    bundle = {**build_bundle(), "fileSizes": file_sizes()}
    data = json.dumps(bundle, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    built = date.fromisoformat(bundle["meta"]["built"])
    page = (SRC / "index.html").read_text(encoding="utf-8")
    replacements = {
        "{{SITE_URL}}": SITE_URL,
        "{{LAST_YEAR}}": str(built.year - 1),
        "{{SNAPSHOT_DATE}}": f"{built.day} {built:%b %Y}",
        "{{OWID_CHARTS}}": str(len(load_json("owid_catalogue.json"))),
        "{{CSS}}": join_sources(SRC / "css", "*.css", 0),
        "{{JS}}": join_sources(SRC / "js", "*.js", 0),
        "{{DATA}}": data,
    }
    for placeholder, value in replacements.items():
        if placeholder not in page:
            raise ValueError(f"{placeholder} is missing from src/index.html")
        page = page.replace(placeholder, value)
    return page


def build() -> Path:
    DIST.mkdir(exist_ok=True)
    # Remove stale generated sub-folders so old files don't linger
    for sub in ("regions", "world-regions", "metrics"):
        folder = DIST / sub
        if folder.exists():
            shutil.rmtree(folder)
    out = DIST / "index.html"
    write_gdp_variants()
    write_catalogue()
    write_regions()
    write_imf_and_un()
    write_groups()
    html = render_page()
    out.write_text(html, encoding="utf-8")
    write_service_worker(html)
    shutil.copytree(SITE, DIST, dirs_exist_ok=True)
    print(f"Built {out.relative_to(ROOT)} ({out.stat().st_size / 1e6:.2f} MB)")
    return out


def source_state() -> dict:
    files = [p for folder in (SRC, DATA, SITE) for p in folder.rglob("*") if p.is_file()]
    return {p: p.stat().st_mtime_ns for p in files}


def serve(port: int) -> None:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(DIST))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Serving http://localhost:{port} (Ctrl+C to stop); reload the page after edits")
    state = source_state()
    try:
        while True:
            time.sleep(0.5)
            current = source_state()
            if current != state:
                state = current
                try:
                    build()
                except (OSError, ValueError) as err:
                    print(f"Build failed: {err}")
    except KeyboardInterrupt:
        server.shutdown()


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the single-file app")
    parser.add_argument("--serve", action="store_true", help="serve locally and rebuild on change")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    build()
    if args.serve:
        serve(args.port)


if __name__ == "__main__":
    main()
