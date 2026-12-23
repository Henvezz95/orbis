"""Assemble the app into dist/: one page (index.html) plus the regions file it loads on demand.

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


def region_index() -> list:
    """[id, name, country, other names]: lets the search find regions before their data is downloaded."""
    regions = load_json("regions.json")["regions"]
    return [[code, r["name"], r["country"], *([r["alias"]] if r.get("alias") else [])] for code, r in regions.items()]


def build_bundle() -> dict:
    """Combine the generated indicators with the hand-edited data files."""
    return {
        **load_json("indicators.json"),
        "isoCountries": load_json("countries.json"),
        "events": load_json("events.json"),
        "owid": load_json("owid_catalogue.json"),
        "regionIndex": region_index(),
    }


def render_page() -> str:
    bundle = build_bundle()
    data = json.dumps(bundle, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
    built = date.fromisoformat(bundle["meta"]["built"])
    page = (SRC / "index.html").read_text(encoding="utf-8")
    replacements = {
        "{{SITE_URL}}": SITE_URL,
        "{{LAST_YEAR}}": str(built.year - 1),
        "{{SNAPSHOT_DATE}}": f"{built.day} {built:%b %Y}",
        "{{CSS}}": join_sources(SRC / "css", "*.css", 4),
        "{{JS}}": join_sources(SRC / "js", "*.js", 6),
        "{{DATA}}": data,
    }
    for placeholder, value in replacements.items():
        if placeholder not in page:
            raise ValueError(f"{placeholder} is missing from src/index.html")
        page = page.replace(placeholder, value)
    return page


def write_regions(path: Path) -> None:
    """European regions: a separate file, downloaded only when that view is opened."""
    regions = {**load_json("regions.json"), "map": load_json("region_map.json")}
    path.write_text(json.dumps(regions, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def build() -> Path:
    DIST.mkdir(exist_ok=True)
    out = DIST / "index.html"
    out.write_text(render_page(), encoding="utf-8")
    write_regions(DIST / "regions.json")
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
