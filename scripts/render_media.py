"""Generate screenshots and animated GIFs for the README and Open Graph card.

Usage:
    python scripts/render_media.py              # render all assets
    python scripts/render_media.py --only og    # render specific assets (og, regions, mobile, gif)

Requires Playwright with Chromium (`pip install -r requirements-dev.txt && playwright install chromium`).
Runs against a local build with the World Bank API blocked so output reflects the deterministic snapshot.
"""
import argparse
import functools
import http.server
import os
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
MEDIA = ROOT / "docs" / "media"
sys.path.insert(0, str(ROOT / "scripts"))
from build import build  # noqa: E402

DESKTOP = {"width": 1440, "height": 756}
MOBILE = {"viewport": {"width": 390, "height": 700}, "device_scale_factor": 2, "has_touch": True, "is_mobile": True}
WINDOWS = ".popup-win:not(.tool-win)"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def wait_for_globe(page):
    """Wait until the globe stops moving and the crisp 2D canvas frame is shown."""
    page.wait_for_selector("#globe[data-ready]")
    page.wait_for_selector("#globe[data-radius]")
    where = "['x', 'y', 'radius'].map(name => document.getElementById('globe').dataset[name]).join()"
    before = None
    while before != (before := page.evaluate(where)):
        page.wait_for_timeout(250)
    page.wait_for_selector("#globe-moving", state="hidden")


def wait_settled(page, charts=True):
    """Wait for chart SVGs, the globe, reveal animations, and status badge to settle."""
    if charts:
        page.wait_for_selector(f"{WINDOWS} .popup-chart-box svg", timeout=30000)
    wait_for_globe(page)
    page.wait_for_selector("#status-led.pending", state="detached", timeout=15000)
    page.wait_for_timeout(1200)  # finish 850 ms chart line-reveal transition


def open_view(browser, base_url, view="", *, context_options=None, charts=True):
    context = browser.new_context(
        reduced_motion="reduce",  # no moving dots on the arcs: the same page always gives the same file
        **(context_options or {"viewport": DESKTOP}))
    page = context.new_page()
    page.route("**/api.worldbank.org/**", lambda route: route.abort())
    page.goto(base_url + view)
    wait_settled(page, charts=charts)
    return context, page


def render_og(browser, base_url):
    """Default desktop hero view (1440x756, 1.91:1) used for Open Graph and the README banner."""
    context, page = open_view(browser, base_url, "")
    try:
        out = SITE / "og-image.png"
        page.screenshot(path=str(out))
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.1f} KB)")
    finally:
        context.close()


def render_regions(browser, base_url):
    """Subnational view: US states GDP per capita comparing California with Texas, New York and USA."""
    view = "#m=oe_gdppc&w=US06;US48,US36,USA&r=97,-39,2.8"
    context, page = open_view(browser, base_url, view)
    try:
        out = MEDIA / "regions.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(out))
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.1f} KB)")
    finally:
        context.close()


def render_mobile(browser, base_url):
    """Phone layout: full-screen globe with resizable chart sheet below."""
    view = "#m=lifeexp&w=ITA,KOR"
    context, page = open_view(browser, base_url, view, context_options=MOBILE)
    try:
        out = MEDIA / "mobile.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(out))
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.1f} KB)")
    finally:
        context.close()


def render_gif(browser, base_url):
    """Animated Gapminder bubble chart GIF produced by the app's built-in GIF exporter."""
    view = "#m=gdppc&w=ITA,KOR,CHN,USA,IND&b=lifeexp,gdppc,1,0,1"
    context, page = open_view(browser, base_url, view, context_options={"viewport": {"width": 1440, "height": 900}})
    try:
        page.wait_for_selector(".tool-bubble .popup-chart-box svg")
        page.locator(".tool-bubble .popup-dl").click()
        page.click(".dl-menu [data-f='video']")
        page.wait_for_selector(".video-stage canvas")
        # If the browser lacks H.264 encoding, GIF is already the only format (shown as text, not a button)
        gif_btn = page.locator(".video-options button:text-is('GIF')")
        if gif_btn.count() > 0:
            gif_btn.click()
        page.click(".video-options button:text-is('Square')")
        page.click(".video-options button:text-is('10 s')")
        page.click(".video-btn.main")
        page.wait_for_selector(".video-stage img", timeout=120000)
        with page.expect_download() as download:
            page.click(".video-btn:text-is('Save')")
        out = MEDIA / "bubble-chart.gif"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(Path(download.value.path()).read_bytes())
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.1f} KB)")
    finally:
        context.close()


TARGETS = {
    "og": render_og,
    "regions": render_regions,
    "mobile": render_mobile,
    "gif": render_gif,
}


def main():
    parser = argparse.ArgumentParser(description="Render README and Open Graph media")
    parser.add_argument("--only", help="comma-separated subset of: " + ", ".join(TARGETS))
    args = parser.parse_args()
    selected = [name.strip() for name in args.only.split(",")] if args.only else list(TARGETS)
    unknown = [name for name in selected if name not in TARGETS]
    if unknown:
        parser.error(f"Unknown target(s): {', '.join(unknown)}")

    dist_dir = build().parent
    handler = functools.partial(QuietHandler, directory=str(dist_dir))
    server = http.server.ThreadingHTTPServer(("localhost", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base_url = f"http://localhost:{server.server_port}/index.html"

    options = {}
    if os.environ.get("HTTPS_PROXY"):
        options["proxy"] = {"server": os.environ["HTTPS_PROXY"], "bypass": "localhost"}
    if os.environ.get("BROWSER_CHANNEL"):
        options["channel"] = os.environ["BROWSER_CHANNEL"]

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(**options)
            try:
                for name in selected:
                    TARGETS[name](browser, base_url)
            finally:
                browser.close()
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
