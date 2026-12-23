"""Browser smoke tests on the built page. The World Bank API is blocked, so they use the
embedded snapshot; d3 and the map geometry still come from the CDN."""
import functools
import http.server
import os
import sys
import threading
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from build import build  # noqa: E402

WINDOWS = ".popup-win:not(.tool-win)"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def fake_owid(route):
    """A tiny chart: blank and future values must be ignored, zeros kept."""
    column = "emissions_total_per_capita"
    rows = [f"entity,code,year,{column}"]
    for i, code in enumerate(["ITA", "KOR", "FRA", "DEU", "ESP", "USA", "CHN", "OWID_KOS", "OWID_WRL"], start=1):
        rows += [f"x,{code},1990,{i}", f"x,{code},2000,", f"x,{code},2010,0", f"x,{code},2020,{i * 2}", f"x,{code},2099,999"]
    route.fulfill(body="\n".join(rows), content_type="text/csv", headers={"Access-Control-Allow-Origin": "*"})


@pytest.fixture(scope="session")
def page_url():
    """Served over HTTP, because the page downloads regions.json when needed."""
    handler = functools.partial(QuietHandler, directory=str(build().parent))
    server = http.server.ThreadingHTTPServer(("localhost", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://localhost:{server.server_port}/index.html"
    server.shutdown()


@pytest.fixture(scope="session")
def browser():
    options = {}
    if os.environ.get("HTTPS_PROXY"):
        options["proxy"] = {"server": os.environ["HTTPS_PROXY"], "bypass": "localhost"}
    if os.environ.get("BROWSER_CHANNEL"):
        options["channel"] = os.environ["BROWSER_CHANNEL"]
    with sync_playwright() as p:
        instance = p.chromium.launch(**options)
        yield instance
        instance.close()


@pytest.fixture
def open_app(browser, page_url):
    errors, contexts = [], []

    def _open(view="", **context_options):
        context = browser.new_context(**{"viewport": {"width": 1440, "height": 900}, **context_options})
        contexts.append(context)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api.worldbank.org/**", lambda route: route.abort())
        page.route("**/ourworldindata.org/**", fake_owid)
        page.goto(page_url + view)
        page.wait_for_selector("path.country-path", state="attached")
        page.wait_for_selector(f"{WINDOWS} svg")
        return page

    yield _open
    for context in contexts:
        context.close()
    assert not errors


def test_default_view(open_app):
    page = open_app()
    assert page.locator(f"{WINDOWS} .popup-name").all_inner_texts() == ["Italy", "South Korea"]
    assert page.locator("g.arc").count() == 2
    assert page.inner_text("#legend-title") == "GDP"
    assert "World Indicators Atlas" in page.inner_text(".brand")


def test_every_metric_and_gdp_measure_renders(open_app):
    page = open_app()
    for key in "12345678":
        page.keyboard.press(key)
        assert page.locator(f"{WINDOWS} .series-line").count() >= 2
    page.keyboard.press("2")
    values = set()
    for measure in ("Nominal", "Real", "PPP"):
        page.click(f"#legend-measure-group >> text={measure}")
        values.add(page.locator(".stat-big").first.inner_text())
    assert len(values) == 3


def test_view_is_restored_from_link(open_app):
    page = open_app("#m=hdi&y=2005&w=ITA,KOR,JPN&b=fertility,gdppc,1,0&k=bottom")
    assert page.inner_text("#legend-title") == "Human Development Index"
    assert page.inner_text("#legend-year") == "2005"
    assert page.locator(".cmp-row:not(.cmp-head)").count() == 3
    page.wait_for_selector(".tool-bubble circle")
    page.wait_for_selector(".tool-rank g.rk")


def test_events_can_be_toggled(open_app):
    page = open_app("#m=u5mr&w=SSD")
    page.wait_for_selector(".series-flag", state="attached")
    page.click("#btn-events")
    page.uncheck("#ev-local")
    assert page.locator(".series-flag").count() == 0


def test_phone_layout(open_app):
    page = open_app(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    assert page.locator(f"{WINDOWS} .popup-name").all_inner_texts() == ["Italy · South Korea"]
    for box in (b.bounding_box() for b in page.locator(".top-bar .btn").all()):
        assert box["x"] >= 0 and box["x"] + box["width"] <= 390


def test_owid_indicator_from_picker(open_app):
    page = open_app("#m=custom&w=ITA")
    page.click(".custom-tab")
    page.select_option("#picker-source", "owid")
    page.fill("#picker-search", "co2 emissions per capita")
    page.click(".pk-row[data-code='owid:co-emissions-per-capita']")
    page.wait_for_selector("#picker:not(.open)", state="attached")
    assert page.inner_text("#legend-coverage") == "8 countries · 1990–2020 · latest values all from 2020"
    assert page.inner_text(".stat-big") == "2.00"
    assert "Our World in Data" in page.text_content("#legend-source")
    page.evaluate("el => { el.value = 2010; el.dispatchEvent(new Event('input')); }", page.query_selector("#tl-range"))
    assert page.inner_text(".stat-big") == "0"
    page.evaluate("el => { el.value = 2001; el.dispatchEvent(new Event('input')); }", page.query_selector("#tl-range"))
    assert page.inner_text(".stat-big") == "N/A"


def test_owid_indicator_from_link(open_app):
    page = open_app("#m=custom&c=owid%3Aco-emissions-per-capita&w=ITA")
    page.wait_for_selector("#legend-title:text('CO₂ emissions per capita')")


def test_bubble_trend(open_app):
    page = open_app("#m=gdp&w=ITA&b=fertility,gdppc,1,0")
    page.wait_for_selector(".bx-stats b")
    assert "r −0." in page.inner_text(".bx-stats")
    page.click(".bx-trend")
    assert not page.is_visible(".bx-stats")
    assert not page.is_visible(".trend-line")


def test_regions_level(open_app):
    page = open_app()
    page.click("[data-level=regions]")
    page.wait_for_selector(".region-path", state="attached")
    names = page.locator(f"{WINDOWS}:visible .popup-name")
    assert names.all_inner_texts() == ["Emilia-Romagna", "Lombardia · Sicilia · Italy"]
    for i in range(12):
        page.locator("#metric-tabs button").nth(i).click()
        assert page.locator(f"{WINDOWS}:visible .series-line").count() == 4
        assert "NaN" not in page.inner_text("body") and "undefined" not in page.inner_text("body")
    page.fill("#country-search", "tuscany")
    page.press("#country-search", "Enter")
    page.wait_for_selector(".popup-name:text('Toscana')")
    page.keyboard.press("e")
    assert names.all_inner_texts() == ["Italy", "South Korea"]
    assert page.locator("#metric-tabs button").count() == 8


def test_regions_are_restored_from_link(open_app):
    page = open_app("#m=eu_life&y=2010&w=ITH5,ITA&b=eu_unemployment,eu_gdp_pps,1,0,1&k=top")
    page.wait_for_selector(".tool-bubble circle")
    page.wait_for_selector(".tool-rank g.rk")
    assert page.inner_text("#legend-title") == "Life expectancy"
    assert page.inner_text("#legend-year") == "2010"
    assert page.locator(f"{WINDOWS} .popup-name").all_inner_texts() == ["Emilia-Romagna · Italy"]
    page.click("[data-level=countries]")
    page.wait_for_selector(".popup-name:text('South Korea')")


def test_missing_regions_file_keeps_the_world_view(open_app):
    page = open_app()
    page.route("**/regions.json", lambda route: route.abort())
    page.click("[data-level=regions]")
    page.wait_for_selector(".toast.show")
    assert page.locator(f"{WINDOWS}:visible .popup-name").all_inner_texts() == ["Italy", "South Korea"]
