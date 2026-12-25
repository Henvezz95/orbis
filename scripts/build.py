"""Assemble the app into dist/: one page (index.html) plus the data files it loads on demand.

Usage:
    python scripts/build.py            # build once
    python scripts/build.py --serve    # build, serve on localhost, rebuild on change

Files in src/css and src/js are joined in file-name order. All JS files share one
function scope, so the numeric prefix matters: a file may only use, at load time,
constants defined in earlier files.
"""
import argparse
import functools
import http.server
import json
import shutil
import threading
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, DATA, SITE, DIST = ROOT / "src", ROOT / "data", ROOT / "site", ROOT / "dist"
SITE_URL = "https://henvezz95.github.io/orbis/"

# Indicators downloaded together with the map of the world's regions: the ones starred at first.
# Each of the others has a small file of its own, so that a visit only downloads what it shows.
WORLD_REGIONS_INCLUDED = ("oe_gdp", "oe_gdppc", "oe_fertility", "oe_life", "oe_population", "oe_unemployment", "oe_degree", "oe_homicides")


def join_sources(folder: Path, pattern: str, indent: int) -> str:
    """Concatenate source files in name order, each under a comment with its path."""
    chunks = []
    for path in sorted(folder.glob(pattern)):
        header = f"/* ---- {path.relative_to(ROOT).as_posix()} ---- */"
        text = f"{header}\n{path.read_text(encoding='utf-8').strip()}"
        chunks.append("\n".join(" " * indent + line if line else "" for line in text.splitlines()))
    return "\n\n".join(chunks)


def load_json(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def region_lists() -> dict:
    """What the page knows about each list of regions before its file is downloaded.

    places: [id, name, country, other names], for the search; regions in both lists appear once.
    """
    europe, world = load_json("regions.json"), load_json("world_regions.json")
    known = {(r["name"], r["country"]) for r in europe["regions"].values()}
    lists = {}
    for level, regions, included in (("regions", europe["regions"], list(europe["metrics"])),
                                     ("oecd", world["regions"], list(WORLD_REGIONS_INCLUDED))):
        places = [[code, r["name"], r["country"], *([r["alias"]] if r.get("alias") else [])] for code, r in regions.items()
                  if level == "regions" or not (code in europe["regions"] or (r["name"], r["country"]) in known)]
        lists[level] = {"places": places, "count": len(regions), "countries": len({r["country"] for r in regions.values()}),
                        "included": included}
    return lists


def imf_coverage() -> dict:
    """{indicator: [countries, first year, last year]}; the values are in files of their own."""
    return {key: [len(series), min(s[0] for s in series.values()), max(s[0] + len(s) - 2 for s in series.values())]
            for key, series in load_json("imf.json")["metrics"].items()}


def build_bundle() -> dict:
    """Combine the generated indicators with the hand-edited data files."""
    return {
        **load_json("indicators.json"),
        "worldMap": load_json("world_map.json"),
        "disputed": {key: {k: area[k] for k in ("name", "claim", "region") if k in area}
                     for key, area in load_json("disputed_areas.json").items()},
        "events": load_json("events.json"),
        "owid": load_json("owid_catalogue.json"),
        "imf": imf_coverage(),
        "unGaps": list(load_json("un.json")["gaps"]),
        "replaced": load_json("imf.json")["replaced"],
        "regionLists": region_lists(),
        "groups": load_json("group_values.json")["groups"],
        "smallPlaces": load_json("small_places.json"),
        "notes": {**load_json("notes.json"), "worldBank": load_json("world_bank_notes.json")},
    }


def file_sizes() -> dict:
    """{file beside the page: bytes}, for the progress bar while it is downloaded."""
    return {path.relative_to(DIST).as_posix(): path.stat().st_size for path in sorted(DIST.rglob("*.json"))}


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
        "{{OWID_CHARTS}}": str(len(bundle["owid"])),
        "{{CSS}}": join_sources(SRC / "css", "*.css", 4),
        "{{JS}}": join_sources(SRC / "js", "*.js", 6),
        "{{DATA}}": data,
    }
    for placeholder, value in replacements.items():
        if placeholder not in page:
            raise ValueError(f"{placeholder} is missing from src/index.html")
        page = page.replace(placeholder, value)
    return page


def write_json(path: Path, content: dict) -> None:
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(content, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def write_regions() -> None:
    """The lists of regions: separate files, downloaded only when a list or an indicator is opened."""
    write_json(DIST / "regions.json", {**load_json("regions.json"), "map": load_json("region_map.json")})
    world = load_json("world_regions.json")
    metrics, sources = world.pop("metrics"), world["meta"].pop("sources")
    write_json(DIST / "world-regions.json", {
        **world,
        "meta": {**world["meta"], "sources": {key: sources[key] for key in WORLD_REGIONS_INCLUDED}},
        "metrics": {key: metrics[key] for key in WORLD_REGIONS_INCLUDED},
        "map": load_json("world_region_map.json"),
    })
    for key in metrics:
        if key not in WORLD_REGIONS_INCLUDED:
            write_json(DIST / "world-regions" / f"{key}.json", {"source": sources[key], "series": metrics[key]})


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


def build() -> Path:
    DIST.mkdir(exist_ok=True)
    out = DIST / "index.html"
    write_regions()
    write_imf_and_un()
    write_groups()
    out.write_text(render_page(), encoding="utf-8")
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
