"""Assemble the app into dist/: one compact page (index.html) and the data files it loads on demand.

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

from region_data import EUROSTAT, FOLDERS, OECD, load_list, unpack

ROOT = Path(__file__).resolve().parent.parent
SRC, DATA, SITE, DIST = ROOT / "src", ROOT / "data", ROOT / "site", ROOT / "dist"
SITE_URL = "https://henvezz95.github.io/orbis/"

# Only the lightweight core metrics come with each regional map; the rest download when chosen.
WORLD_REGIONS_INCLUDED = ("oe_gdp", "oe_gdppc", "oe_population")
EUROPE_INCLUDED = ("eu_gdp", "eu_population")
# The two lists of regions: level in the app, its places and map in data/, its indicators, and its files in dist/
REGION_LEVELS = (
    ("regions", "regions.json", "region_map.json", EUROSTAT, "regions", EUROPE_INCLUDED),
    ("oecd", "world_regions.json", "world_region_map.json", OECD, "world-regions", WORLD_REGIONS_INCLUDED),
)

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
    text = re.sub(r"\s*([{};,>~])\s*|(:)\s+", r"\1\2", text)  # not before ":", as in ".menu :hover"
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


def declared_names(line: str) -> list:
    """Names that a line declares for all files: only what is not indented is shared."""
    found = re.match(r"(?:const|let|var|class|(?:async )?function\*?)\s+(?:([\w$]+)|[\[{](.*?)[\]}]\s*=)", line)
    if not found:
        return []
    single, several = found.groups()
    if single:
        return [single]
    # [a, b] and { a, b: c, d = 1 }: the names are a, b (or c) and d
    parts = [part.split("=")[0].split(":")[-1].strip(" .") for part in several.split(",")]
    return [part for part in parts if part]


def check_names(folder: Path) -> None:
    """All files share one scope: a name declared twice stops the whole app, or silently replaces a function."""
    places = {}
    for path in sorted(folder.glob("*.js")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for name in declared_names(line):
                places.setdefault(name, []).append(f"{path.name}:{number}")
    twice = [f"  {name}: {', '.join(where)}" for name, where in places.items() if len(where) > 1]
    if twice:
        raise ValueError("Names declared more than once in src/js:\n" + "\n".join(twice))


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


def data_files() -> dict:
    """{name: [bytes, fingerprint]} of the files beside the page. The size is for the progress bar; the
    fingerprint is part of the address, so visitors get a new copy when the content changes, and only then."""
    folders = {DIST / folder for *_, folder, _ in REGION_LEVELS}  # in the lists of indicators instead (region_rows)
    return {path.relative_to(DIST).as_posix(): fingerprint(path) for path in sorted(DIST.rglob("*.json")) if path.parent not in folders}


def fingerprint(path: Path) -> list:
    return [path.stat().st_size, hashlib.sha256(path.read_bytes()).hexdigest()[:8]]


def write_gdp_variants() -> None:
    """Externalize Real and PPP GDP series into dist/metrics/{real,ppp}.json."""
    metrics = load_json("indicators.json")["metrics"]
    for name, keys in GDP_VARIANT_FILES.items():
        write_json(DIST / "metrics" / f"{name}.json", {key: metrics[key] for key in keys if key in metrics})


def region_source(name: str, entry: dict, updated: str) -> str:
    """The full credit of a regional indicator; src/js/10_sources.js finds the address of the table in it."""
    tables = [entry["table"], *([entry["per"]["table"]] if isinstance(entry.get("per"), dict) and "table" in entry["per"] else [])]
    credit = f"; {entry['credit']}" if "credit" in entry else ""
    if name == EUROSTAT:
        return f"Eurostat, table{'s' if len(tables) > 1 else ''} {' and '.join(tables)} (updated {updated}){credit}"
    return f"OECD ({updated[:4]}), Regions, Cities and Local Areas database, table {tables[0].split(',')[0]} (downloaded {updated}){credit}"


def region_indicators(name: str) -> dict:
    """{indicator: content of its file}: the figures, their source, what they measure and how to show them."""
    contents = {}
    for entry in load_list(name):
        data = json.loads((FOLDERS[name] / f"{entry['key']}.json").read_text(encoding="utf-8"))
        contents[entry["key"]] = {
            "source": region_source(name, entry, data.pop("updated")),
            **{field: entry[field] for field in ("about", "notes", "format", "colors", "scale", "good") if field in entry},
            **data,
        }
    return contents


def region_rows(name: str, folder: str, contents: dict, places: dict) -> list:
    """One line per indicator for the app's list, with the size and fingerprint of its file."""
    rows = []
    for entry in load_list(name):
        row = {"key": entry["key"]}
        path = DIST / folder / f"{entry['key']}.json"
        if path.exists():
            row["file"] = fingerprint(path)
        if "name" in entry:  # the main ones are described in src/js/30_region_metrics.js
            own = [series for place, series in contents[entry["key"]]["series"].items() if place in places["regions"]]
            years = [year for series in own for year in unpack(series)]
            row.update({field: entry[field] for field in ("name", "theme", "group", "unit", "short", "words", "popular", "world", "oecd") if field in entry},
                       regions=len(own), years=[min(years), max(years)])
        rows.append(row)
    return rows


def write_catalogue(region_lists: dict) -> None:
    """Externalize searchable indicator metadata and regional place names into dist/catalogue.json."""
    indicators = load_json("indicators.json")
    write_json(DIST / "catalogue.json", {
        "wdi": indicators["wdi"],
        "owid": load_json("owid_catalogue.json"),
        "imf": imf_coverage(),
        "unGaps": list(load_json("un.json")["gaps"]),
        "regionPlaces": region_places(),
        "regionIndicators": region_lists,
    })


def write_regions() -> dict:
    """The lists of regions: one file with the map and what is on screen first, and a small one per further
    indicator. Returns the lists of indicators, which go to that file and to the catalogue."""
    lists = {}
    for level, places_name, map_name, name, folder, included in REGION_LEVELS:
        places = load_json(places_name)
        contents = region_indicators(name)
        for key, content in contents.items():
            if key not in included:
                write_json(DIST / folder / f"{key}.json", content)
        lists[level] = region_rows(name, folder, contents, places)
        write_json(DIST / f"{folder}.json", {
            **places, "list": lists[level], "indicators": {key: contents[key] for key in included}, "map": load_json(map_name),
        })
    return lists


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


def render_page() -> str:
    """After the files beside the page are written: it knows their sizes and fingerprints."""
    bundle = {**build_bundle(), "files": data_files()}
    data = json.dumps(bundle, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    built = date.fromisoformat(bundle["meta"]["built"])
    page = (SRC / "index.html").read_text(encoding="utf-8")
    replacements = {
        "{{SITE_URL}}": SITE_URL,
        "{{LAST_YEAR}}": str(built.year - 1),
        "{{SNAPSHOT_DATE}}": f"{built.day} {built:%b %Y}",
        "{{OWID_CHARTS}}": str(len(load_json("owid_catalogue.json"))),
        "{{EUROSTAT_INDICATORS}}": str(len(load_json("eurostat_indicators.json"))),
        "{{OECD_INDICATORS}}": str(len(load_json("oecd_indicators.json"))),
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
    check_names(SRC / "js")
    DIST.mkdir(exist_ok=True)
    # Remove stale generated sub-folders so old files don't linger
    for sub in ("regions", "world-regions", "metrics", "imf", "un"):
        folder = DIST / sub
        if folder.exists():
            shutil.rmtree(folder)
    out = DIST / "index.html"
    write_gdp_variants()
    write_catalogue(write_regions())
    write_imf_and_un()
    write_groups()
    out.write_text(render_page(), encoding="utf-8")
    shutil.copytree(SITE, DIST, dirs_exist_ok=True)
    print(f"Built {DIST.name}/{out.name} ({out.stat().st_size / 1e6:.2f} MB)")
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
    try:
        build()
    except ValueError as err:
        raise SystemExit(f"Build failed: {err}") from None
    if args.serve:
        serve(args.port)


if __name__ == "__main__":
    main()
