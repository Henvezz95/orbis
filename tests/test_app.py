"""Browser smoke tests on the built page. The World Bank API is blocked, so they use the
embedded snapshot, and jsDelivr is replaced by the copies of the libraries in site/lib/."""
import base64
import functools
import http.server
import itertools
import json
import os
import re
import sys
import threading
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from build import build  # noqa: E402

WINDOWS = ".popup-win:not(.tool-win)"
BUNDLED = json.loads((ROOT / "data" / "indicators.json").read_text(encoding="utf-8"))
OWID_CHARTS = json.loads((ROOT / "data" / "owid_catalogue.json").read_text(encoding="utf-8"))


def library_copy(url):
    """The file in site/lib/ for an address of jsDelivr: .../npm/d3@7.9.2/dist/d3.min.js -> d3-7.9.2.js"""
    return ROOT / "site" / "lib" / f"{url.split('/npm/')[1].split('/')[0].replace('@', '-')}.js"


def fake_jsdelivr(route):
    """The tests must not depend on another server: once, it failed half of them."""
    route.fulfill(path=library_copy(route.request.url), content_type="text/javascript", headers={"Access-Control-Allow-Origin": "*"})


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def fake_owid(route):
    """A tiny chart: blank and future values must be ignored, zeros kept."""
    slug, _, kind = route.request.url.split("/grapher/")[1].split("?")[0].partition(".")
    column = next(chart["column"] for chart in OWID_CHARTS
                  if chart["slug"] == slug and route.request.url.endswith(chart.get("view", "")))
    if kind == "metadata.json":
        details = {"chart": {"subtitle": "Emissions from [fossil fuels](#dod:fossil) and industry, **without** land use, as countries report them."},
                   "columns": {column: {"descriptionShort": "Not needed."}}}
        route.fulfill(body=json.dumps(details), content_type="application/json", headers={"Access-Control-Allow-Origin": "*"})
        return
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

    def _open(view="", charts=True, before=None, **context_options):
        context = browser.new_context(**{"viewport": {"width": 1440, "height": 900}, **context_options})
        contexts.append(context)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/api.worldbank.org/**", lambda route: route.abort())
        page.route("**/ourworldindata.org/**", fake_owid)
        page.route("**/cdn.jsdelivr.net/**", fake_jsdelivr)
        if before:
            before(page)
        page.goto(page_url + view)
        page.wait_for_selector("#globe[data-ready]")
        if charts:
            page.wait_for_selector(f"{WINDOWS} .popup-chart-box svg")
        return page

    yield _open
    for context in contexts:
        context.close()
    assert not errors


def wait_for_globe(page):
    """Until it rests: another canvas shows it while it moves or changes colour."""
    page.wait_for_selector("#globe[data-radius]")
    where = "['x', 'y', 'radius'].map(name => document.getElementById('globe').dataset[name]).join()"
    before = None
    while before != (before := page.evaluate(where)):
        page.wait_for_timeout(250)
    page.wait_for_selector("#globe-moving", state="hidden")


def globe_box(page):
    """Where the globe is on the page: left, top, right, bottom."""
    wait_for_globe(page)
    canvas = page.locator("#globe").bounding_box()
    x, y, radius = (int(page.get_attribute("#globe", f"data-{name}")) for name in ("x", "y", "radius"))
    return canvas["x"] + x - radius, canvas["y"] + y - radius, canvas["x"] + x + radius, canvas["y"] + y + radius


def globe_centre(page):
    left, top, right, bottom = globe_box(page)
    return (left + right) / 2, (top + bottom) / 2


COUNT_COLOURS = """canvas => {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    const count = new Map();
    new Uint32Array(data.buffer).forEach(colour => count.set(colour, (count.get(colour) || 0) + 1));
    return [...count.values()].filter(pixels => pixels > 20).length;
}"""


def test_default_view(open_app):
    page = open_app()
    assert page.locator(f"{WINDOWS} .popup-name").all_inner_texts() == ["Italy", "South Korea"]
    assert page.locator("g.arc").count() == 2
    assert page.inner_text("#legend-title") == "GDP"
    assert "World Indicators Atlas" in page.inner_text(".brand")


def test_works_without_jsdelivr(open_app):
    """With the copies of the libraries on the site: the page, the moving globe and a GIF."""
    used = []
    def block(page):
        page.route("**/cdn.jsdelivr.net/**", lambda route: route.abort())
        page.on("requestfinished", lambda request: used.append(request.url.split("/lib/")[1]) if "/lib/" in request.url else None)
    page = open_app("#m=gdppc&w=ITA&k=top", before=block)
    page.wait_for_selector(".tool-rank .popup-chart-box svg")
    _, data = make_video(page, "rank", "GIF", "10 s")
    assert data[:6] == b"GIF89a"
    assert {name.rsplit("-", 1)[0] for name in used} >= {"d3", "topojson-client", "earcut", "gifenc"}


def test_every_library_has_a_copy():
    code = "".join(path.read_text(encoding="utf-8") for path in [ROOT / "src" / "index.html", *(ROOT / "src" / "js").glob("*.js")])
    libraries = set(re.findall(r'"(?:https://cdn\.jsdelivr\.net/npm/)?([a-z0-9-]+@[\d.]+/[^"]+)"', code))
    assert len(libraries) == 5
    copies = {library_copy(f"/npm/{library}") for library in libraries}
    assert copies == set((ROOT / "site" / "lib").glob("*.js"))
    assert all(f"lib/{copy.name}" in code for copy in copies if copy.name.startswith(("d3", "topojson")))


def test_every_metric_and_gdp_measure_renders(open_app):
    page = open_app()
    for key in "12345678":
        page.keyboard.press(key)
        assert page.locator(f"{WINDOWS} .series-line").count() >= 2
    page.keyboard.press("2")
    values = set()
    for measure in ("Nominal", "Real", "PPP"):
        prev = page.locator(".stat-big").first.inner_text()
        page.click(f"#legend-measure-group >> text={measure}")
        if measure != "Nominal":
            page.wait_for_function("p => document.querySelector('.stat-big')?.innerText !== p", arg=prev, timeout=10000)
        values.add(page.locator(".stat-big").first.inner_text())
    assert len(values) == 3


def test_view_is_restored_from_link(open_app):
    page = open_app("#m=hdi&y=2005&w=ITA,KOR,JPN&b=fertility,gdppc,1,0&k=bottom")
    assert page.inner_text("#legend-title") == "Human Development Index"
    assert page.inner_text("#legend-year") == "2005"
    assert page.locator(".cmp-row:not(.cmp-head)").count() == 3
    page.wait_for_selector(".tool-bubble .popup-chart-box circle")
    page.wait_for_selector(".tool-rank g.rk")


def test_events_can_be_toggled(open_app):
    page = open_app("#m=u5mr&w=SSD")
    page.wait_for_selector(".series-flag", state="attached")
    page.click("#btn-view")
    page.uncheck("#ev-local")
    assert page.locator(".series-flag").count() == 0


PHONE = {"viewport": {"width": 390, "height": 700}, "is_mobile": True, "has_touch": True}


class Finger:
    """Touch events through the browser itself, so that it may also scroll or cancel them."""

    def __init__(self, page):
        self.page, self.cdp = page, page.context.new_cdp_session(page)

    def _send(self, kind, *points):
        self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in points]})

    def down(self, x, y):
        self.x, self.y = x, y
        self._send("touchStart", (x, y))

    def move(self, x, y, steps=10):
        for i in range(1, steps + 1):
            self._send("touchMove", (self.x + (x - self.x) * i / steps, self.y + (y - self.y) * i / steps))
            self.page.wait_for_timeout(16)
        self.x, self.y = x, y

    def up(self):
        self._send("touchEnd")


def middle(page, selector):
    box = page.locator(selector).first.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def card_order(page):
    return page.locator(f"{WINDOWS} .popup-name").evaluate_all("els => els.map(e => e.textContent)")


def sheet_height(page):
    page.wait_for_selector(".stage:not(.sheet-moving)")
    return 700 - page.locator("#ph-sheet").bounding_box()["y"]


def test_phone_starts_with_the_globe_and_opens_the_sheet(open_app):
    page = open_app(charts=False, **PHONE)
    assert not page.is_visible(".top-bar") and not page.is_visible("#ph-sheet")
    left, _, right, _ = globe_box(page)
    assert right - left > 340
    page.tap("#ph-search")
    page.fill(".li-search", "ital")
    page.tap(".ph-search-list .li-row")
    page.wait_for_selector(f"{WINDOWS} .series-line")
    assert 300 < sheet_height(page) < 450
    assert page.locator(".popup-chart-box").bounding_box()["height"] > 230
    page.tap(".popup-add")
    page.tap(".li-chip:text('France')")
    page.wait_for_function("document.querySelectorAll('.series-line').length === 2")
    page.tap(f"{WINDOWS} .popup-close")
    page.wait_for_selector("#ph-sheet", state="hidden")


def test_phone_fits_small_screens(open_app):
    page = open_app("#m=u5mr&w=ITA,KOR;FRA&b=fertility,gdppc,1,0&k=top",
                    **{**PHONE, "viewport": {"width": 360, "height": 560}})
    page.wait_for_selector(".stage:not(.sheet-moving)")
    for button in ("#ph-metric", "#ph-level", "#ph-menu", ".ph-handle .ph-add"):
        page.tap(button)
        page.wait_for_timeout(250)
        for selector in (".ph-top > *", ".ph-strip", ".ph-panel", ".ph-panel :not(.wh-themes *)"):
            for box in (b.bounding_box() for b in page.locator(selector).all() if b.is_visible()):
                assert box["x"] >= 0 and box["x"] + box["width"] <= 360, (button, selector)
        page.touchscreen.tap(180, 555)
        page.wait_for_timeout(250)


def test_phone_sheet_follows_the_handle(open_app):
    page = open_app("#m=gdp&w=ITA", **PHONE)
    finger = Finger(page)
    start = sheet_height(page)
    x, y = middle(page, "#ph-handle")
    finger.down(x, y)
    finger.move(x, y - 120)
    finger.up()
    page.wait_for_timeout(300)
    assert abs(sheet_height(page) - start - 120) < 6
    x, y = middle(page, "#ph-handle")
    finger.down(x, y)
    finger.move(x, 690, steps=25)
    finger.up()
    page.wait_for_timeout(400)
    assert sheet_height(page) == 40 and page.inner_text("#ph-dots") == "1 chart"
    page.touchscreen.tap(*middle(page, "#ph-handle"))
    page.wait_for_timeout(500)
    assert abs(sheet_height(page) - start - 120) < 6


def test_phone_hold_to_move_merge_and_undo(open_app):
    page = open_app("#m=gdp&w=ITA;FRA;DEU", **PHONE)
    finger = Finger(page)
    sheet_height(page)

    def hold_first_and_drop(target, offset):
        finger.down(*middle(page, f"{WINDOWS} .popup-title"))
        page.wait_for_timeout(750)
        x, y = page.evaluate("""([i, dx]) => {
            const r = [...document.querySelectorAll('.popup-win:not(.lifted)')][i].getBoundingClientRect();
            return [r.left + r.width / 2 + dx * r.width, r.top + r.height / 2];
        }""", [target, offset])
        finger.move(x, y)
        page.wait_for_timeout(100)
        finger.up()
        page.wait_for_selector(".stage:not(.lifting)")
        page.wait_for_timeout(100)

    hold_first_and_drop(0, 0.5)  # just right of France
    assert card_order(page) == ["France", "Italy", "Germany"]
    page.evaluate("document.querySelector('#popups-layer').scrollTo({ left: 0, behavior: 'instant' })")
    page.wait_for_timeout(200)
    hold_first_and_drop(0, 0)  # onto Italy
    assert card_order(page) == ["Italy · France", "Germany"]
    page.tap(".toast button")
    page.wait_for_timeout(300)
    assert card_order(page) == ["France", "Italy", "Germany"]


def test_turning_the_phone_shows_only_the_chart(open_app):
    page = open_app("#m=gdp&w=ITA", **PHONE)
    sheet_height(page)
    page.set_viewport_size({"width": 740, "height": 350})
    page.wait_for_selector(".stage.sideways:not(.sheet-moving)")
    page.wait_for_timeout(200)
    assert page.locator(".popup-chart-box").bounding_box()["height"] > 270
    page.set_viewport_size({"width": 1280, "height": 800})  # and the desktop layout comes back
    page.wait_for_selector(".top-bar")
    assert page.locator(".stage > #popups-layer").count() == 1
    assert page.locator(".legend-card .timeline").count() == 1


CO2 = "owid:co-emissions-per-capita"


def set_year(page, year):
    page.evaluate("([el, y]) => { el.value = y; el.dispatchEvent(new Event('input')); }", [page.query_selector("#tl-range"), year])


def test_indicator_from_the_list(open_app):
    page = open_app("#m=gdp&w=ITA")
    page.click("#btn-indicator")
    page.click(".wh-themes button:has-text('environment')")
    page.click(".wh-list .li-row:has-text('CO₂ emissions per capita')")
    page.wait_for_selector("#legend-title:text('CO₂ emissions per capita')")
    assert page.inner_text("#legend-coverage") == "8 countries · 1990–2020 · latest values all from 2020"
    assert page.inner_text(".stat-big") == "2"
    assert "Our World in Data" in page.text_content("#legend-source")
    set_year(page, 2010)
    assert page.inner_text(".stat-big") == "0"
    set_year(page, 2001)
    assert page.inner_text(".stat-big") == "N/A"


def test_every_indicator_has_a_theme_and_opens_from_it(open_app):
    page = open_app()
    page.click("#btn-indicator")
    page.wait_for_selector(".wh-themes button >> nth=1", timeout=10000)
    total = int("".join(c for c in page.get_attribute(".li-search", "placeholder") if c.isdigit()))
    counts = [int(t) for t in page.locator(".wh-themes button i").all_inner_texts()]
    assert total > 1500 and sum(counts[1:]) == total
    for i in range(1, len(counts)):
        page.locator(".wh-themes button").nth(i).click()
        for group in page.locator(".wh-group").all():
            group.click()
        assert page.locator(".wh-list .li-row").count() == counts[i]


def test_starred_indicators_are_remembered(open_app):
    page = open_app(f"#m={CO2}&w=ITA")
    page.wait_for_selector("#legend-title:text('CO₂ emissions per capita')")
    page.click("#btn-star")
    assert page.locator("#metric-tabs .active").inner_text().endswith("CO₂ emissions per capita")
    page.keyboard.press("1")
    assert page.locator(".stat-cell").count() == 9
    page.reload()
    page.wait_for_function("document.querySelectorAll('.stat-cell').length === 9")  # loaded in the background
    page.click("#metric-tabs button >> nth=0")
    page.click("#btn-star")
    assert page.locator("#metric-tabs button").count() == 8
    page.click("#btn-indicator")
    page.click(".li-link:text('Restore')")
    assert page.locator("#metric-tabs button").count() == 8 and page.inner_text("#metric-tabs button >> nth=0") == "1GDP"


@pytest.mark.parametrize("view, title", [
    ("#m=custom&w=ITA", "Population"),
    ("#m=custom&c=owid%3Aco-emissions-per-capita&w=ITA&b=custom,gdppc,1,0", "CO₂ emissions per capita"),
])
def test_links_from_older_versions(open_app, view, title):
    page = open_app(view)
    page.wait_for_selector(f"#legend-title:text('{title}')")
    if "&b=" in view:
        page.wait_for_selector(".tool-bubble .popup-chart-box circle")
        assert page.inner_text(".tool-bubble .popup-name") == "CO₂ emissions per capita vs GDP/capita"


def test_failed_download_keeps_the_indicator(open_app):
    page = open_app()
    page.fill("#country-search", "unemployment")
    page.press("#country-search", "Enter")
    page.wait_for_selector(".toast.show:has-text('Unemployment')")
    assert page.inner_text("#legend-title") == "GDP"


def test_every_chart_names_its_source(open_app):
    page = open_app("#m=u5mr&w=ITA&b=hdi,gdppc,1,0&k=top")
    page.wait_for_selector(".tool-rank g.rk")
    page.wait_for_selector(".tool-bubble .popup-chart-box circle")
    lines = page.locator(".source-names").all_inner_texts()
    assert len(lines) == 3 and all(line.startswith("Source") for line in lines)
    assert "UN IGME" in lines[0] and "UNDP" in lines[2] + lines[1] and "World Bank" in lines[2] + lines[1]
    links = page.locator(".source-names a").evaluate_all("els => els.map(e => e.href)")
    assert all(link.startswith("https://") and "undefined" not in link for link in links)
    for window in (WINDOWS, ".tool-bubble", ".tool-rank"):
        page.locator(f"{window} .popup-header").click(position={"x": 60, "y": 10})
        page.click(f"{window} .popup-dl")
        with page.expect_download() as download:
            page.click(".dl-menu [data-f=csv]")
        assert "Source" in Path(download.value.path()).read_text(encoding="utf-8").splitlines()[0]


def test_bubble_trend(open_app):
    page = open_app("#m=gdp&w=ITA&b=fertility,gdppc,1,0")
    page.wait_for_selector(".bx-stats b")
    assert "r −0." in page.inner_text(".bx-stats")
    page.click(".bx-trend")
    assert not page.is_visible(".bx-stats")
    assert not page.is_visible(".trend-line")


def go_to(page, place):
    page.click("#btn-place")
    page.click(f"#drop .li-row:has-text('{place}’s regions')")


def visible_charts(page):
    return page.locator(f"{WINDOWS}:visible .popup-name").all_inner_texts()


def open_every_tab(page, expected):
    """Choose every shortcut in the bar; those of the regions download when chosen."""
    tabs = page.locator("#metric-tabs button")
    assert tabs.count() == expected
    for i in range(expected):
        tabs.nth(i).click()
        page.wait_for_selector(f"#metric-tabs button.active:nth-child({i + 1})")
        yield tabs.nth(i).inner_text()


def open_every_indicator(page, publisher):
    """Choose every indicator of a list of regions, theme by theme."""
    page.keyboard.press("i")
    themes = page.locator(".wh-themes button").count()
    page.locator(".wh-themes button").first.click()  # takes the focus out of the search box
    page.keyboard.press("Escape")
    for theme in range(1, themes):  # after the starred ones
        rows = None
        i = 0
        while rows is None or i < rows:
            page.keyboard.press("i")
            page.locator(".wh-themes button").nth(theme).click()
            rows = page.locator(".wh-list .li-row").count()
            name = page.locator(".wh-list .li-row b").nth(i).inner_text()
            page.locator(".wh-list .li-row").nth(i).click()
            page.locator("#legend-title").get_by_text(name, exact=True).wait_for()
            assert publisher in page.inner_text("#legend-source"), name
            wait_for_globe(page)
            assert page.locator("#globe").evaluate(COUNT_COLOURS) > 50, name
            assert "NaN" not in page.inner_text("body") and "undefined" not in page.inner_text("body"), name
            i += 1


def test_every_indicator_of_europes_regions(open_app):
    page = open_app("#m=eu_gdp&w=ITH5,ITA")
    page.wait_for_selector("#globe[data-map=regions]")
    open_every_indicator(page, "Eurostat")


def test_regions_level(open_app):
    page = open_app()
    go_to(page, "Europe")
    page.wait_for_selector("#globe[data-map=regions]")
    assert visible_charts(page) == ["Emilia-Romagna", "Lombardia · Sicilia · Italy"]
    for name in open_every_tab(page, 12):
        assert page.locator(f"{WINDOWS}:visible .series-line").count() == 4, name
        assert "NaN" not in page.inner_text("body") and "undefined" not in page.inner_text("body")
    page.fill("#country-search", "tuscany")
    page.press("#country-search", "Enter")
    page.wait_for_selector(".popup-name:text('Toscana')")
    page.keyboard.press("e")
    assert visible_charts(page) == ["Italy", "South Korea"]
    assert page.locator("#metric-tabs button").count() == 8


def test_indicator_and_year_follow_to_another_place(open_app):
    page = open_app("#m=fertility&y=2005&w=ITA")
    go_to(page, "Europe")
    page.wait_for_selector("#globe[data-map=regions]")
    assert (page.inner_text("#legend-title"), page.inner_text("#legend-year")) == ("Fertility rate", "2005")
    page.click("#metric-tabs >> text=Life exp.")
    page.click("#place-back")
    assert (page.inner_text("#legend-title"), page.inner_text("#legend-year")) == ("Life expectancy", "2005")
    page.click("#metric-tabs >> text=HDI")  # regions do not have it
    page.keyboard.press("e")
    page.wait_for_selector(".toast.show:has-text('Human Development Index')")
    page.go_back()  # the browser's Back button returns to the world, as it was
    page.wait_for_selector("#legend-title:text('Human Development Index')")


def test_from_a_country_to_its_regions(open_app):
    page = open_app("#m=gdppc&w=FRA;USA")
    assert page.locator(".see-regions:visible").all_inner_texts() == ["See 27 regions ›", "See 51 states ›"]
    page.click(".see-regions:has-text('51')")
    page.wait_for_selector("#globe[data-map=oecd]")
    assert visible_charts(page) == ["United States · California · Texas · Florida"]
    page.click("#place-back")
    page.click(".see-regions:has-text('27')")
    page.wait_for_selector("#btn-place:has-text('Europe')")
    assert visible_charts(page) == ["France · Île-de-France · Rhône-Alpes · Provence-Alpes-Côte d’Azur"]
    assert page.inner_text("#legend-title") == "GDP per capita"


def test_search_reaches_the_other_list_of_places(open_app):
    page = open_app()
    page.fill("#country-search", "tuscany")
    page.press("#country-search", "Enter")
    page.wait_for_selector(".popup-name:text('Toscana')")
    page.fill("#country-search", "japan")
    page.press("#country-search", "Enter")
    page.wait_for_selector(".popup-name:text('Japan')")
    page.click("#btn-indicator")
    page.fill(".li-search", "tourist nights")  # only regions have it
    page.click(".wh-list .li-row")
    page.wait_for_selector("#legend-title:text('Tourist nights per resident')")


def test_regions_are_restored_from_link(open_app):
    page = open_app("#m=eu_life&y=2010&w=ITH5,ITA&b=eu_unemployment,eu_gdp_pps,1,0,1&k=top")
    page.wait_for_selector(".tool-bubble .popup-chart-box circle")
    page.wait_for_selector(".tool-rank g.rk")
    assert page.inner_text("#legend-title") == "Life expectancy"
    assert page.inner_text("#legend-year") == "2010"
    assert page.locator(f"{WINDOWS} .popup-name").all_inner_texts() == ["Emilia-Romagna · Italy"]
    page.click("#place-back")
    page.wait_for_selector(".popup-name:text('South Korea')")


def test_world_regions(open_app):
    page = open_app()
    requests = []
    page.on("request", lambda r: requests.append(urlsplit(r.url).path.rsplit("/", 1)[1]) if "localhost" in r.url else None)
    go_to(page, "World")
    page.wait_for_selector("#globe[data-map=oecd]")
    assert visible_charts(page) == ["California", "Lombardia · Bavaria · Guangdong"]
    assert requests == ["world-regions.json"]  # what is on screen at first comes in one file
    for name in open_every_tab(page, 8):
        assert page.locator(f"{WINDOWS}:visible .series-line").count() >= 3, name
        assert "NaN" not in page.inner_text("body") and "undefined" not in page.inner_text("body")
    assert len(requests) == 1 + 5  # three of the eight came with the map
    open_every_indicator(page, "OECD")
    listed = json.loads((ROOT / "data" / "oecd_indicators.json").read_text(encoding="utf-8"))
    assert len(requests) == 1 + len(listed) - 3 and len(set(requests)) == len(requests)


def test_world_regions_gdp_measures(open_app):
    page = open_app("#m=oe_gdppc&w=ITC4")
    values = {}
    for measure in ("Nominal", "Real", "PPP"):
        page.click(f"#legend-measure-group >> text={measure}")
        values[measure] = float(page.locator(".stat-big").first.inner_text().strip("$").replace(",", ""))
    assert 40_000 < values["Nominal"] < values["Real"] < values["PPP"] < 100_000  # Lombardy, since 2024


def test_gdp_measure_chosen_for_regions_reaches_the_countries(open_app):
    """The countries' figures for it are in a file of their own."""
    page = open_app("#m=oe_gdppc&w=US06")
    page.click("#legend-measure-group >> text=PPP")
    page.keyboard.press("w")
    page.wait_for_selector("#btn-place:has-text('World') >> nth=0")
    page.wait_for_selector("#legend-world:has-text('$')")
    assert "PPP" in page.inner_text("#legend-unit")
    wait_for_globe(page)
    assert page.locator("#globe").evaluate(COUNT_COLOURS) > 50


def test_regional_indicator_from_a_window(open_app):
    page = open_app("#m=eu_gdp&w=ITH5")
    cell = page.locator(f"{WINDOWS} .stat-cell:has-text('LIFE')")
    assert cell.locator(".v").inner_text() == "···"
    cell.click()
    page.wait_for_selector(f"{WINDOWS} .stat-cell.active:has-text('LIFE')")
    assert 80 < float(page.locator(f"{WINDOWS} .stat-cell.active .v").inner_text()) < 90


def test_three_lists_of_places(open_app):
    """The first choice comes back after visiting lists that lack it."""
    page = open_app("#m=hdi&y=2010&w=ITA")
    page.keyboard.press("w")
    page.wait_for_selector(".toast.show:has-text('Human Development Index')")
    page.keyboard.press("e")
    page.wait_for_selector("#btn-place:has-text('Europe')")
    page.keyboard.press("w")
    page.wait_for_selector("#btn-place:has-text('World’s regions')")
    page.go_back()
    page.wait_for_selector("#btn-place:has-text('Europe')")
    page.go_back()
    page.wait_for_selector("#btn-place:has-text('World’s regions')")
    page.go_back()
    page.wait_for_selector("#legend-title:text-is('Human Development Index')")
    assert visible_charts(page) == ["Italy"]


def test_new_charts_projection_theme_and_transforms(open_app):
    page = open_app("#m=gdp&w=ITA,KOR")
    # Indexed 100 and % of World transforms
    page.click(".scale-btn:text-is('100')")
    assert "base " in page.inner_text(f"{WINDOWS} .popup-chart-box")
    page.click(".scale-btn:text-is('% Wld')")
    assert "%" in page.inner_text(f"{WINDOWS} .popup-chart-box")
    # Distribution plot
    page.keyboard.press("d")
    page.wait_for_selector(".tool-dist .popup-chart-box circle")
    # Rankings filters
    page.keyboard.press("r")
    page.wait_for_selector(".tool-rank g.rk")
    page.select_option(".rk-pop", "10000000")
    page.wait_for_timeout(500)
    # Bubble swap & weighted trend
    page.keyboard.press("b")
    page.wait_for_selector(".tool-bubble .popup-chart-box circle")
    page.click(".bx-swap")
    page.click(".bx-weighted")
    assert "pop-weighted" in page.inner_text(".bx-stats")
    # Flat map & dark theme toggles
    page.keyboard.press("m")
    page.wait_for_selector("#globe[data-mode='flat']")
    page.click("#btn-view")
    page.check("#dark-theme")
    assert page.evaluate("document.documentElement.dataset.theme") == "dark"
    # Playback speed toggle
    page.click("#tl-speed")
    assert page.inner_text("#tl-speed") == "2×"
    # Embed mode
    emb = open_app("#m=gdp&w=ITA&embed=1")
    assert emb.evaluate("document.body.classList.contains('embed')")
    assert emb.locator("#embed-badge").is_visible()


def drag_window(page, title, x, y):
    """Drag a window by its title to a point of the stage."""
    box = page.locator(f"{WINDOWS}:visible .popup-name:text-is('{title}')").bounding_box()
    stage = page.locator("#stage").bounding_box()
    page.mouse.move(box["x"] + 8, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(stage["x"] + x, stage["y"] + y, steps=8)
    page.mouse.up()
    page.wait_for_timeout(500)  # the globe glides to its new place


def window_box(page, title):
    """Position in the stage, rounded to shares of its size."""
    box = page.locator(f"{WINDOWS}:visible", has=page.locator(f".popup-name:text-is('{title}')")).bounding_box()
    stage = page.locator("#stage").bounding_box()
    return tuple(round(v, 1) for v in ((box["x"] - stage["x"]) / stage["width"], (box["y"] - stage["y"]) / stage["height"],
                                       box["width"] / stage["width"], box["height"] / stage["height"]))


def test_windows_dock_to_edges_and_corners(open_app):
    page = open_app()
    stage = page.locator("#stage").bounding_box()
    width, height = stage["width"], stage["height"]
    middle = globe_centre(page)[0]
    drag_window(page, "Italy", 4, height / 2)
    assert window_box(page, "Italy") == (0.0, 0.0, 0.5, 1.0)
    assert globe_centre(page)[0] > middle + 200  # the globe moves to the free half
    drag_window(page, "South Korea", width - 4, height - 40)
    assert window_box(page, "South Korea") == (0.5, 0.5, 0.5, 0.5)

    # The line between the two moves both
    handle = page.locator(f"{WINDOWS}.docked .rz-e").first.bounding_box()
    page.mouse.move(handle["x"] + 4, handle["y"] + 200)
    page.mouse.down()
    page.mouse.move(width * 0.4, handle["y"] + 200, steps=5)
    page.mouse.up()
    assert window_box(page, "Italy")[2] == 0.4 and window_box(page, "South Korea")[0] == 0.4

    # The link keeps them; dragging one away gives it its size back
    page.wait_for_function("location.hash.includes('d=0:0,0,') && !location.hash.includes('d=0:0,0,50')")
    again = open_app("#" + page.url.split("#", 1)[1])
    assert window_box(again, "Italy") == window_box(page, "Italy")
    drag_window(page, "Italy", width * 0.3, 30)
    drag_window(page, "South Korea", width * 0.7, 200)
    assert page.locator(f"{WINDOWS}.docked").count() == 0
    assert page.locator(WINDOWS).first.bounding_box()["width"] == 348
    assert abs(globe_centre(page)[0] - middle) < 2


def test_docking_from_the_keyboard_and_the_layout_menu(open_app):
    page = open_app("#m=gdp&w=ITA")
    for key, expected in (("ArrowRight", (0.5, 0.0, 0.5, 1.0)), ("ArrowUp", (0.5, 0.0, 0.5, 0.5)), ("ArrowLeft", (0.0, 0.0, 0.5, 0.5)),
                          ("ArrowUp", (0.0, 0.0, 1.0, 1.0))):
        page.keyboard.press(f"Shift+{key}")
        assert window_box(page, "Italy") == expected, key
    assert page.inner_text("#legend-year") == "Latest"  # plain arrows change the year, not these
    page.keyboard.press("Shift+ArrowDown")
    assert page.locator(f"{WINDOWS}.docked").count() == 0
    page.click(".popup-place")
    page.click("[aria-label='Bottom half']")
    assert window_box(page, "Italy") == (0.0, 0.5, 1.0, 0.5)
    page.dblclick(".popup-name")
    assert window_box(page, "Italy") == (0.0, 0.0, 1.0, 1.0)
    page.dblclick(".popup-name")
    assert page.locator(f"{WINDOWS}.docked").count() == 0


def test_arranged_charts_never_overlap(open_app):
    page = open_app("#m=gdp&w=ITA;KOR")
    page.keyboard.press("a")
    for place in ("France", "Germany", "Spain"):
        page.fill("#country-search", place)
        page.press("#country-search", "Enter")
        page.wait_for_timeout(400)
        boxes = page.locator(".popup-win:visible").evaluate_all("els => els.map(e => e.getBoundingClientRect().toJSON())")
        assert all(a["right"] <= b["left"] + 1 or b["right"] <= a["left"] + 1 or a["bottom"] <= b["top"] + 1 or b["bottom"] <= a["top"] + 1
                   for i, a in enumerate(boxes) for b in boxes[:i])
        assert globe_box(page)[2] < min(box["left"] for box in boxes)
    page.keyboard.press("a")
    assert page.locator(".docked").count() == 0


TABLET = {"has_touch": True, "is_mobile": True}


def test_tablets_switch_layout_when_turned(open_app):
    page = open_app("#m=gdppc&w=ITA;KOR;FRA&d=1:50,0,100,100", viewport={"width": 1180, "height": 730}, **TABLET)
    classes = lambda: page.evaluate("document.documentElement.className").split()
    assert classes() == ["touch"]
    assert page.locator(".for-keys:visible, .help-keys:visible").count() == 0
    assert window_box(page, "South Korea") == (0.5, 0.0, 0.5, 1.0)
    chart = page.locator(WINDOWS).first.bounding_box()
    assert chart["y"] + chart["height"] < page.locator("#legend-card").bounding_box()["y"]

    page.set_viewport_size({"width": 820, "height": 1090})
    page.wait_for_timeout(700)
    assert sorted(classes()) == ["phone", "wide"]
    first, second = (page.locator(WINDOWS).nth(i).bounding_box() for i in (0, 1))
    assert first["x"] >= 0 and second["x"] > first["x"] + first["width"] and second["x"] + second["width"] <= 820
    assert first["height"] == second["height"]
    page.tap("#ph-metric")
    page.wait_for_selector(".ph-panel.open")
    assert page.locator("#ph-panel").bounding_box()["width"] < 500

    page.set_viewport_size({"width": 1180, "height": 730})
    page.wait_for_timeout(500)
    assert classes() == ["touch"]
    assert window_box(page, "South Korea") == (0.5, 0.0, 0.5, 1.0)


def test_narrow_computer_windows_keep_the_desktop_layout(open_app):
    page = open_app(viewport={"width": 820, "height": 900})
    assert page.evaluate("document.documentElement.className") == ""


def test_missing_regions_file_keeps_the_world_view(open_app):
    page = open_app()
    page.route("**/regions.json*", lambda route: route.abort())
    go_to(page, "Europe")
    page.wait_for_selector(".toast.show")
    assert page.locator(f"{WINDOWS}:visible .popup-name").all_inner_texts() == ["Italy", "South Korea"]


def test_places_are_picked_on_the_globe(open_app):
    page = open_app("#m=gdppc&w=ITA&r=53,10,1")  # Brazil in the middle
    x, y = globe_centre(page)
    page.mouse.move(x, y)
    page.wait_for_selector("#tt-name:text-is('Brazil')")
    page.mouse.move(*globe_box(page)[:2])  # beside the globe
    page.wait_for_selector("#globe-tooltip", state="hidden")
    page.mouse.click(x, y)
    page.wait_for_selector(".popup-name:text-is('Brazil')")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 150, y, steps=4)  # turning the globe does not open a chart
    page.mouse.up()
    page.wait_for_timeout(300)
    assert page.locator(WINDOWS).count() == 2


def test_a_tap_beside_a_small_island_counts(open_app):
    page = open_app("#m=gdppc&w=ITA&r=77.3,-18.1,1", **PHONE)
    sheet_height(page)
    x, y = globe_centre(page)
    page.touchscreen.tap(x, y + 6)  # in the sea
    page.wait_for_selector(".popup-name:text-is('Jamaica')")


@pytest.mark.parametrize("has_chip", [True, False])
def test_the_globe_is_always_drawn(open_app, has_chip):
    """In motion by the graphics chip or, without it, by the same canvas as at rest."""
    block = lambda page: page.route(re.compile("earcut"), lambda route: route.abort())
    page = open_app("#m=gdppc&w=ITA", before=None if has_chip else block)
    x, y = globe_centre(page)
    # Noted by the page: on a busy computer the globe is at rest again before a question from here arrives
    page.evaluate("""() => {
        const moving = document.getElementById("globe-moving");
        window.chipSeen = false;
        new MutationObserver(() => { window.chipSeen ||= moving.style.visibility === "visible"; }).observe(moving, { attributeFilter: ["style"] });
    }""")
    colours = f"""globe => document.getElementById("globe-moving").style.visibility === "visible" ? null : ({COUNT_COLOURS})(globe)"""
    page.mouse.move(x, y)
    page.mouse.down()
    for i in range(60):
        page.mouse.move(x + 3 * i, y)
        page.wait_for_timeout(50)
        drawn = page.locator("#globe").evaluate(colours)  # null: the chip has it
        assert drawn is None or drawn > 5
    page.mouse.up()
    seen = page.evaluate("window.chipSeen")
    if not page.evaluate("!!document.createElement('canvas').getContext('webgl2')"):
        has_chip = False
    assert seen == has_chip
    wait_for_globe(page)
    assert page.locator("#globe").evaluate(COUNT_COLOURS) > 30


def test_cards_out_of_view_catch_up(open_app):
    page = open_app("#m=gdppc&w=ITA;KOR;FRA;DEU;ESP;JPN", **PHONE)
    sheet_height(page)
    page.wait_for_selector(".popup-win.far", state="attached")
    set_year(page, 1995)
    page.wait_for_function("[...document.querySelectorAll('.stat-sub')].every(el => el.textContent.endsWith('1995'))")


def test_playback_keeps_the_globe_sharp(open_app):
    page = open_app("#m=gdp&w=ITA", **PHONE, device_scale_factor=3)
    sheet_height(page)
    wait_for_globe(page)
    page.click("#tl-play")
    colours = set()
    for _ in range(25):
        page.wait_for_timeout(250)
        assert not page.locator("#globe-moving").is_visible()
        assert page.locator("#globe").evaluate("canvas => canvas.width / canvas.clientWidth") == 3
        colours.add(page.locator("#globe").evaluate("canvas => canvas.toDataURL().length"))
    assert len(colours) > 10  # and every year has its colours


@pytest.mark.parametrize("options", [PHONE, {}], ids=["phone", "desktop"])
def test_places_leave_a_comparison(open_app, options):
    page = open_app("#m=gdppc&w=ITA,DEU,FRA", **options)
    names = lambda: page.locator(".cmp-row .nm").all_inner_texts()
    colours = lambda: page.locator(".cmp-row .sw").evaluate_all("els => els.map(e => e.style.backgroundColor)")
    before = names(), colours()
    page.click("[aria-label='Remove Germany']")
    assert names() == ["Italy", "France"] and page.locator(".series-line").count() == 2
    page.click(".toast.show button")
    assert (names(), colours()) == before
    page.click("[aria-label='Remove Germany']")
    page.click("[aria-label='Remove Italy']")
    assert page.inner_text(".popup-name") == "France" and page.locator(".series-line").count() == 1


def test_public_finances(open_app):
    page = open_app("#m=imf:debt&w=ITA,JPN")
    page.wait_for_selector("#btn-indicator:has-text('Public debt')")
    assert page.locator(".series-line").count() == 2
    assert page.inner_text(".source-names").strip() == "Source: IMF"
    assert "recorded years only" in page.get_attribute(".source-names", "title")
    assert page.inner_text("#status-text").startswith("Snapshot")


@pytest.mark.parametrize("link, name", [
    ("#m=AG.LND.PRCP.MM&w=ITA", "Rain and snow"),  # the World Bank repeats one average
    ("#m=custom&c=AG.LND.PRCP.MM&w=ITA", "Rain and snow"),
])
def test_replaced_indicators_open_the_new_one(open_app, link, name):
    page = open_app(link)
    page.wait_for_selector(f"#btn-indicator:has-text('{name}')")


def test_replaced_indicators_are_not_listed(open_app):
    page = open_app()
    page.click("#btn-indicator")
    page.fill(".li-search", "government debt")
    names = page.locator(".wh-list .li-row").all_inner_texts()
    assert any(name.startswith("Public debt") for name in names)
    assert not any("Central government debt, total\n% of GDP" in name for name in names)


def test_inflation_gaps_come_from_the_imf(open_app):
    """The World Bank's own values stay; the IMF adds the countries and years without one."""
    rows = [{"countryiso3code": code, "date": str(year), "value": 5.0, "countryname": ""}
            for code in ("ITA", "FRA", "DEU", "ESP", "KOR", "USA") for year in range(2015, 2025)]
    answer = lambda route: route.fulfill(json=[{}, rows], headers={"Access-Control-Allow-Origin": "*"})
    page = open_app("#m=FP.CPI.TOTL.ZG&w=ITA;TWN", before=lambda p: p.route("**/api.worldbank.org/**FP.CPI**", answer))
    page.wait_for_selector("#btn-indicator:has-text('Inflation')")
    page.wait_for_selector(f"{WINDOWS}:has-text('Taiwan') .series-line")
    italy, taiwan = (page.locator(WINDOWS, has_text=name).first for name in ("Italy", "Taiwan"))
    assert italy.locator(".source-names").inner_text() == "Source: World Bank"
    assert taiwan.locator(".source-names").inner_text() == "Source: IMF"
    assert "5.00%" in page.locator(WINDOWS, has_text="Italy").first.inner_text()


def choose(page, *choices):
    for choice in choices:
        page.click(f".save-options button:text-is('{choice}')")


def open_save_window(page, window, *choices):
    """The save window of a chart, or of the map, with these choices made and the preview ready."""
    if window == "map":
        page.click("#btn-view")
        page.click("[data-action='saveMap']")
    else:
        page.locator(f"{window} .popup-dl").first.click()
        page.click(".dl-menu [data-f='picture']")
    page.wait_for_selector(".save-stage canvas")
    choose(page, *choices)


def save_picture(page, window, *choices, close=True):
    """Name and content of the file with these choices; the first one is the format."""
    open_save_window(page, window, *choices)
    shapes = {"As shown": "shown", "16:9": "wide", "4:3": "classic", "1:1": "square", "9:16": "tall"}
    expected = [shapes[c] for c in choices if c in shapes] + [c.lower() for c in choices if c in ("Light", "Dark")]
    page.wait_for_function("words => words.every(word => (document.querySelector('.save-stage').dataset.shows || '').split(' ').includes(word))",
                           arg=[choices[0].lower(), *expected])
    with page.expect_download() as download:
        page.click(f".save-btn:text-is('Save {choices[0]}')")
    if close:
        page.keyboard.press("Escape")
    return download.value.suggested_filename, Path(download.value.path()).read_bytes()


def make_video(page, kind, *choices):
    """Opens the save window of a chart, picks the choices and returns the finished video."""
    page.wait_for_selector(f".tool-{kind} .popup-chart-box svg")
    open_save_window(page, f".tool-{kind}", *choices)
    page.click(".save-btn.main")
    page.wait_for_selector(".save-stage video, .save-stage img", timeout=120000)
    with page.expect_download() as download:
        page.click(".save-btn:text-is('Save')")
    return download.value.suggested_filename, Path(download.value.path()).read_bytes()


def test_distribution_as_gif(open_app):
    page = open_app("#m=gdppc&w=ITA,KOR&dist=1")
    name, data = make_video(page, "dist", "GIF", "10 s")
    assert name.startswith("distribution-gdp-per-capita-") and data[:6] == b"GIF89a"


def test_exports_say_what_was_chosen(open_app):
    """An index is not in dollars, and a filtered ranking is not one of the world."""
    page = open_app("#m=gdppc&w=ITA,KOR&wm=idx&k=top&kf=5,1000000")
    page.wait_for_selector(".tool-rank g.rk")
    texts = svg_texts(page, WINDOWS)[1]
    assert texts[1].startswith("index, 1960 = 100") and "base 1960 = 100" in texts
    name, texts = svg_texts(page, ".tool-rank")
    assert name == "highest-gdp-per-capita-south-asia-over-1m-people.svg"
    assert " ".join(texts[:2]) == "Highest GDP per capita · South Asia · over 1M people"  # in two lines
    assert "India" in texts and "Luxembourg" not in texts and "East Asia & Pacific" not in texts
    name, _ = make_video(page, "rank", "GIF", "10 s")
    assert name.startswith("highest-gdp-per-capita-south-asia-over-1m-people-")


def test_no_index_for_values_below_zero(open_app):
    page = open_app("#m=imf:balance&w=ITA,USA", charts=False)
    page.wait_for_selector("#legend-title:text-is('Budget deficit or surplus')")
    page.wait_for_selector(f"{WINDOWS} .popup-metric-label, {WINDOWS} .scale-btn")
    assert "100" not in page.locator(f"{WINDOWS} .scale-btn").all_inner_texts()
    # Marks only for what stands out: 2020 for the United States, not every recession
    assert 1 <= page.locator(f"{WINDOWS} .series-flag[data-iso=USA]").count() <= 3


READABLE = """() => {
    const numbers = colour => (colour.match(/[\\d.]+/g) || [0, 0, 0, 0]).map(Number);
    const light = rgb => rgb.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const behind = node => {
        for (let n = node; n; n = n.parentElement) {
            const c = numbers(getComputedStyle(n).backgroundColor);
            if (c.length === 3 || c[3] > 0.9) return c;
        }
        return numbers(getComputedStyle(document.body).backgroundColor);
    };
    return [...document.querySelectorAll("body *")].filter(el => {
        const text = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
        if (!text || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || el.getAttribute("opacity") < 0.3 && el.hasAttribute("opacity")) return false;
        const svg = el.ownerSVGElement;
        const [a, b] = [light(numbers(getComputedStyle(el)[svg ? "fill" : "color"])), light(behind(svg ? svg.parentElement : el))];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 3;
    }).map(el => `${el.getAttribute("class")}: ${el.textContent.trim().slice(0, 30)}`);
}"""


@pytest.mark.parametrize("options", [{}, PHONE], ids=["desktop", "phone"])
def test_dark_theme_is_readable(open_app, options):
    def choose_dark(page):
        page.add_init_script("localStorage.setItem('orbis.theme', 'dark')")
    page = open_app("#m=gdppc&w=ITA;ITA,KOR&b=lifeexp,gdppc,1,0,1&k=top&dist=1", before=choose_dark, **options)
    page.wait_for_selector(".tool-dist circle", state="attached")
    page.wait_for_timeout(1000)
    assert page.evaluate(READABLE) == []
    if not options:
        page.keyboard.press("i")
        page.wait_for_selector(".wh-list .li-row")
        assert page.evaluate(READABLE) == []


def test_pictures_are_light_in_the_dark_theme(open_app):
    def choose_dark(page):
        page.add_init_script("localStorage.setItem('orbis.theme', 'dark')")
    pictures = []
    for before in (None, choose_dark):
        page = open_app("#m=gdppc&w=ITA,KOR&b=lifeexp,gdppc,1,0,1", before=before)
        page.wait_for_selector(".tool-bubble .popup-chart-box circle")
        page.wait_for_timeout(1500)
        pictures.append([download_svg(page, window)[1] for window in (WINDOWS, ".tool-bubble")])
    assert pictures[0] == pictures[1]


def test_visitors_get_corrected_files(open_app):
    """Every data file is asked for by the fingerprint of its content, and kept for the next visit."""
    page = open_app("#m=imf:debt&w=ITA", charts=False, before=lambda page: page.add_init_script(
        "Object.defineProperty(navigator, 'webdriver', { get: () => false })"))
    page.wait_for_selector("#legend-title:text-is('Public debt')")
    page.wait_for_function("navigator.serviceWorker.controller")
    files = page.evaluate("async () => { const c = await caches.open('orbis-files-1'); await (await fetch('groups.json?v=1')).text(); await (await fetch('groups.json?v=2')).text(); "
                          "await new Promise(done => setTimeout(done, 1000)); return (await c.keys()).map(r => new URL(r.url)).map(u => u.pathname + u.search); }")
    assert [name for name in files if "groups" in name] == ["/groups.json?v=2"]  # one copy of each, the last one
    versions = page.evaluate("[...performance.getEntriesByType('resource')].map(e => e.name).filter(name => name.includes('debt.json'))")
    assert versions and all(re.search(r"debt\.json\?v=[0-9a-f]{8}$", name) for name in versions)


def test_rankings_as_gif(open_app):
    page = open_app("#m=gdppc&w=ITA&k=top")
    page.wait_for_selector(".tool-rank .popup-chart-box svg")
    open_save_window(page, ".tool-rank", "GIF")
    page.select_option("[aria-label='First year']", "2023")
    page.select_option("[aria-label='Last year']", "2010")  # before the first one, which must move
    assert page.input_value("[aria-label='First year']") == "2009"
    page.keyboard.press("Escape")
    assert page.locator(".save-overlay").is_hidden()
    name, data = make_video(page, "rank", "GIF", "1:1", "10 s")
    assert name.startswith("highest-gdp-per-capita-19") and name.endswith(".gif")
    assert data[:6] == b"GIF89a" and [int.from_bytes(data[i:i + 2], "little") for i in (6, 8)] == [540, 540]
    assert len(re.findall(rb"\x21\xf9\x04.\x08\x00", data, re.S)) == 125  # 10 seconds of frames of 0.08


def test_bubble_chart_as_mp4(open_app):
    page = open_app("#m=gdppc&w=ITA&b=lifeexp,gdppc,1,0")
    can_encode = page.evaluate("""async () => !!window.VideoEncoder && (await VideoEncoder.isConfigSupported(
        { codec: "avc1.42e028", width: 1920, height: 1080, avc: { format: "avc" } })).supported""")
    if not can_encode:
        pytest.skip("no H.264 encoder in this browser")
    name, data = make_video(page, "bubble", "MP4", "16:9", "10 s")
    assert name.startswith("life-expectancy-vs-gdp-per-capita-") and name.endswith(".mp4")
    assert data[4:8] == b"ftyp" and b"avc1" in data and b"avcC" in data


SVG = "{http://www.w3.org/2000/svg}"


def download_svg(page, window):
    name, content = save_picture(page, window, "SVG", "As shown", "Light")
    return name, content.decode()


def svg_names(content):
    return ["".join(node.itertext()) for node in ElementTree.fromstring(content).iter(f"{SVG}text")]


def svg_texts(page, window):
    name, content = download_svg(page, window)
    return name, svg_names(content.encode())


@pytest.mark.parametrize("view, window, texts", [
    ("#m=gdppc&w=ITA,KOR", WINDOWS, ["Italy · South Korea — GDP per capita", "South Korea", "Orbis Terrarum"]),
    ("#m=gdppc&w=ITA,IND&b=lifeexp,gdppc,1,0,1", ".tool-bubble", ["Life expectancy vs GDP per capita", "India", "Orbis Terrarum"]),
    ("#m=lifeexp&k=top", ".tool-rank", ["Highest Life expectancy", "#1", "Orbis Terrarum"]),
])
def test_charts_as_svg(open_app, view, window, texts):
    """The file has to work without the page: no CSS variables, nothing that only reacts to the pointer."""
    page = open_app(view, charts=False)
    page.wait_for_selector(f"{window} .popup-chart-box svg")
    page.wait_for_timeout(1000)
    name, content = download_svg(page, window)
    assert name.endswith(".svg")
    root = ElementTree.fromstring(content.encode())
    assert root.tag == f"{SVG}svg" and float(root.get("width")) >= 420
    found = ["".join(node.itertext()) for node in root.iter(f"{SVG}text")]
    assert not set(texts) - set(found)
    assert any(text.startswith("Source") for text in found)
    assert not re.search(r"var\(--|transparent|display: *none|cursor|paint-order|NaN", content)


@pytest.mark.parametrize("view, choices", [
    ("#m=gdppc", ["As shown", "Light"]),
    ("#m=gdppc&proj=flat", ["16:9", "Dark"]),
    ("#m=oe_gdppc&r=97,-39,2.8", ["1:1", "Light"]),
])
def test_map_as_svg(open_app, view, choices):
    """Shapes, not a picture of them, in a file that works without the page."""
    page = open_app(view, charts=False)
    wait_for_globe(page)
    name, content = save_picture(page, "map", "SVG", *choices)
    assert re.fullmatch(r"map-gdp-per-capita-.+\.svg", name)
    root = ElementTree.fromstring(content)
    assert len(list(root.iter(f"{SVG}path"))) > 100 and not list(root.iter(f"{SVG}image"))
    texts = svg_names(content)
    assert {"Orbis Terrarum", "github.com/Henvezz95/orbis", "no data"} <= set(texts)
    assert any(text.startswith("Source") for text in texts)
    content = content.decode()
    assert not re.search(r"var\(--|rgba?\(|NaN|undefined|null", content)
    ids = [node.get("id") for node in root.iter() if node.get("id")]
    assert len(ids) == len(set(ids)) and set(re.findall(r"url\(#([^)]+)\)", content)) <= set(ids)


def test_names_beside_bubbles_never_overlap(open_app):
    page = open_app("#m=gdppc&w=ITA,KOR,CHN,USA,IND&b=lifeexp,gdppc,1,0,1")
    measure = """svg => {
        const box = node => { const b = node.getBBox(); return [b.x, b.y, b.x + b.width, b.y + b.height]; };
        return { plot: box(svg.querySelector("rect[fill='var(--plot-bg)']")), names: [...svg.querySelectorAll("text[paint-order]")].map(box) };
    }"""
    for year in (1960, 1987, 2009, 2024):
        set_year(page, year)
        page.wait_for_timeout(900)
        found = page.locator(".tool-bubble .popup-chart-box svg").evaluate(measure)
        assert len(found["names"]) == 5
        assert all(found["plot"][0] <= box[0] and box[2] <= found["plot"][2] + 1 for box in found["names"])
        for one, other in itertools.combinations(found["names"], 2):
            wide, high = (min(one[i + 2], other[i + 2]) - max(one[i], other[i]) for i in (0, 1))
            assert wide <= 1 or high <= 1, (year, one, other)


def test_phones_save_a_picture(open_app):
    page = open_app("#m=gdppc&w=ITA", **PHONE)
    page.locator(f"{WINDOWS} .popup-opts").tap()
    page.tap("#ph-panel button:text-is('Image')")
    page.wait_for_selector(".save-stage canvas")
    choose(page, "SVG")
    with page.expect_download() as download:
        page.tap(".save-btn:text-is('Save SVG')")
    assert download.value.suggested_filename == "italy-gdp-per-capita.svg"


def picture_of(page, data, kind):
    """Size, colour of the paper beside the corner and transparency there, as a browser reads the file."""
    return page.evaluate("""async ([data, type]) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type }));
        const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        return [image.width, image.height, ...ctx.getImageData(20, 20, 1, 1).data];
    }""", [base64.b64encode(data).decode(), kind])


@pytest.mark.parametrize("view, window", [
    ("#m=gdppc&w=ITA,KOR&y=2010", WINDOWS),
    ("#m=gdppc&w=ITA&b=lifeexp,gdppc,1,0,1", ".tool-bubble"),
    ("#m=gdppc&w=ITA&k=top", ".tool-rank"),
    ("#m=gdppc&w=ITA&dist=1", ".tool-dist"),
    ("#m=gdppc&w=ITA", "map"),
    ("#m=gdppc&w=ITA&proj=flat", "map"),
], ids=["lines", "bubbles", "rankings", "distribution", "globe", "flat map"])
def test_pictures_have_the_chosen_shape_and_colours(open_app, view, window):
    page = open_app(view)
    page.wait_for_timeout(1000)
    before = page.evaluate("document.querySelector('#globe').toDataURL()")
    name, png = save_picture(page, window, "PNG", "16:9", "Dark")
    assert name.endswith(".png") and png[:4] == b"\x89PNG"
    assert picture_of(page, png, "image/png") == [1920, 1080, 27, 33, 42, 255]
    # The choices are remembered; a square one, larger, with the paper of the light theme
    open_save_window(page, window)
    assert page.locator(".save-options button.active").all_inner_texts()[:3] == ["PNG", "16:9", "Dark"]
    page.keyboard.press("Escape")
    open_save_window(page, window, "JPG", "1:1", "Light")
    page.select_option(".save-size select", label="1440 × 1440 px")
    with page.expect_download() as download:
        page.click(".save-btn:text-is('Save JPG')")
    width, height, *paper = picture_of(page, Path(download.value.path()).read_bytes(), "image/jpeg")
    assert [width, height] == [1440, 1440] and all(abs(a - b) < 4 for a, b in zip(paper, [250, 250, 246, 255]))
    page.keyboard.press("Escape")
    _, png = save_picture(page, window, "PNG", "As shown", "Transparent")
    assert picture_of(page, png, "image/png")[5] == 0
    page.wait_for_timeout(500)
    assert page.evaluate("document.querySelector('#globe').toDataURL()") == before  # the page is as it was


@pytest.mark.parametrize("window, left", [(WINDOWS, [1, 0]), (".tool-bubble", [0, 1]), ("map", [0, 0])], ids=["lines", "bubbles", "map"])
def test_links_can_open_a_single_chart(open_app, window, left):
    page = open_app("#m=gdppc&w=ITA,KOR;USA&y=2010&b=lifeexp,gdppc,1,0,1")
    page.wait_for_selector(".tool-bubble .popup-chart-box circle")
    page.evaluate("() => { navigator.clipboard.writeText = async text => { window.copied = text; }; }")
    open_save_window(page, window)
    page.click(".save-link .save-btn:text-is('Copy link')")
    link = page.evaluate("window.copied")
    other = open_app("#" + link.split("#")[1], charts=False)
    other.wait_for_timeout(1500)
    assert [other.locator(WINDOWS).count(), other.locator(".tool-bubble").count()] == left
    assert other.inner_text("#legend-year") == "2010"


def test_pictures_name_the_repository(open_app):
    page = open_app("#m=gdppc&w=ITA")
    _, svg = save_picture(page, WINDOWS, "SVG")
    assert "Orbis Terrarum" in svg.decode() and "github.com/Henvezz95/orbis" in svg.decode()


def test_tall_rankings_show_more_places(open_app):
    page = open_app("#m=lifeexp&k=top", charts=False)
    page.wait_for_selector(".tool-rank g.rk")
    places = lambda *choices: len([text for text in svg_names(save_picture(page, ".tool-rank", "SVG", *choices)[1]) if text.startswith("#")])
    assert places("9:16") > places("1:1") >= places("16:9") >= 12


def test_only_charts_through_the_years_have_videos(open_app):
    page = open_app("#m=gdppc&w=ITA")
    formats = lambda: page.locator(".save-options .ph-line").first.locator("button").all_inner_texts()
    open_save_window(page, WINDOWS)
    assert formats() == ["PNG", "JPG", "SVG"]
    page.keyboard.press("Escape")
    open_save_window(page, "map")
    assert formats() == ["PNG", "JPG", "SVG"]


def test_phones_can_share_a_video(open_app):
    page = open_app("#m=gdppc&k=top", charts=False, **PHONE)
    page.evaluate("() => { navigator.canShare = () => true; navigator.share = async data => { window.shared = data.files[0].name; }; }")
    page.locator(".tool-rank .popup-opts").tap()
    page.tap("#ph-panel button:text-is('Image or video')")
    page.wait_for_selector(".save-stage canvas")
    page.tap(".save-btn:text-is('Share…')")
    page.wait_for_function("window.shared && window.shared.endsWith('.png')")
    page.evaluate("() => { navigator.share = async data => { window.link = data.url; }; }")
    page.tap(".save-btn:text-is('Share link…')")
    assert "k=top" in page.evaluate("window.link")
    page.evaluate("() => { navigator.share = async data => { window.shared = data.files[0].name; }; }")
    choose(page, "GIF", "10 s")
    page.tap(".save-btn.main")
    page.wait_for_selector(".save-stage img", timeout=120000)
    page.tap(".save-btn:text-is('Share…')")
    page.wait_for_function("window.shared && window.shared.endsWith('.gif')")


def test_gdp_gaps_come_from_the_imf(open_app):
    """Taiwan has no World Bank figures at all, Poland none before 1990: a live update must keep the IMF's."""
    rows = [{"countryiso3code": code, "date": str(year), "value": 5e11, "countryname": ""} for year in range(1990, date.today().year)
            for code in [code for code in BUNDLED["metrics"]["gdp"] if code not in ("TWN", "WLD", "SSD")]]
    rows += [{"countryiso3code": "SSD", "date": str(year), "value": 9e9, "countryname": ""} for year in range(2008, 2016)]
    answer = lambda route: route.fulfill(json=[{}, rows], headers={"Access-Control-Allow-Origin": "*"})
    page = open_app("#m=gdp&w=TWN;POL;SSD", before=lambda p: p.route("**/api.worldbank.org/**NY.GDP.MKTP.CD**", answer))
    page.wait_for_selector("#status-led.live")
    taiwan, poland, sudan = (page.locator(WINDOWS, has_text=name).first for name in ("Taiwan", "Poland", "South Sudan"))
    assert [w.locator(".source-names").inner_text() for w in (taiwan, poland, sudan)] == ["Source: IMF", "Sources: World Bank, IMF", "Source: IMF"]
    assert "$500B" in poland.inner_text() and "1980:" in poland.inner_text()
    assert "$9.00B" not in sudan.inner_text() and "2011:" in sudan.inner_text()
    poland.locator(".notes-btn").click()
    assert "1980–1989: from the IMF, because the World Bank has no figures." in page.locator(".notes-menu").inner_text()


def test_birth_events_are_not_on_gdp_charts(open_app):
    page = open_app("#m=fertility&w=TWN")
    assert page.locator(f"{WINDOWS} .series-flag").count() == 1  # Year of the Tiger, 2010
    page = open_app("#m=gdppc&w=TWN")
    page.wait_for_selector(f"{WINDOWS} .series-line")
    assert page.locator(f"{WINDOWS} .series-flag").count() == 0


def world_bank_answer(values, codes, first=2015):
    """The same values for every place; the later ones are what the World Bank sends as projections."""
    rows = [{"countryiso3code": code, "date": str(first + i), "value": value, "countryname": ""}
            for code in codes for i, value in enumerate(values)]
    return lambda route: route.fulfill(json=[{}, rows], headers={"Access-Control-Allow-Origin": "*"})


def test_un_projections_are_ignored_in_a_download(open_app):
    limit = BUNDLED["lastRecorded"]["SM.POP.NETM"][0]
    values = [1e5 * (i + 1) for i in range(limit - 2015 + 1)] + [9e6, 9e6]
    answer = world_bank_answer(values, ["ITA", "UKR", "DEU", "FRA", "ESP", "USA"])
    page = open_app("#m=SM.POP.NETM&w=UKR", before=lambda p: p.route("**/api.worldbank.org/**SM.POP.NETM**", answer))
    page.wait_for_selector("#btn-indicator:has-text('Net migration')")
    text = page.locator(WINDOWS).first.inner_text()
    assert "9.00M" not in text and str(limit) in text and str(limit + 1) not in text
    assert "people per year" in text
    assert f"without UN projections (after {limit})" in page.get_attribute(".source-names", "title")


def test_live_refresh_does_not_bring_projections_back(open_app):
    """Italy has statistics of its own for the last years, Nigeria only the UN's projections."""
    limit = BUNDLED["lastRecorded"]["SP.POP.TOTL"][0]
    values = [6e7] * (limit - 2015 + 1) + [7e7]
    answer = world_bank_answer(values, list(BUNDLED["names"]))
    page = open_app("#m=population&w=ITA;NGA", before=lambda p: p.route("**/api.worldbank.org/**SP.POP.TOTL**", answer))
    page.wait_for_selector("#status-led.live")
    page.wait_for_selector(f"{WINDOWS}:has-text('Nigeria'):has-text('60.0M')")
    nigeria = page.locator(WINDOWS, has_text="Nigeria").first.inner_text()
    assert str(limit) in nigeria and "70.0M" not in nigeria


GROUPS = {g["id"]: g["members"].split() for g in json.loads((ROOT / "data" / "group_values.json").read_text(encoding="utf-8"))["groups"]}


def test_groups_are_found_and_compared(open_app):
    page = open_app("#m=gdppc&w=ITA")
    page.fill("#country-search", "eu")
    assert page.locator("#search-results .li-row b").first.inner_text() == "European Union"
    page.fill("#country-search", "")
    page.mouse.click(700, 890)
    page.click(f"{WINDOWS} .popup-add")
    ideas = page.locator(".add-results .search-item")
    page.wait_for_function("document.querySelector('.add-results .val').textContent.startsWith('$')")
    assert ideas.first.inner_text().startswith("European Union 27 countries")
    names = " ".join(ideas.all_inner_texts())
    assert "Eurozone" in names and "G7" in names and "World" in names
    assert "ASEAN" not in names and "Europe 4" not in names  # not Italy's; no data for this indicator
    ideas.first.click()
    page.wait_for_selector(".cmp-row:has-text('European Union') .vl:has-text('$')")
    assert page.locator(".series-line").count() == 2
    assert page.locator("g.arc").count() == 1  # groups have no arc: their countries are outlined
    page.wait_for_function("location.hash.includes('w=ITA,EUU')")


def test_a_group_shows_its_members(open_app):
    page = open_app("#m=population&w=EUU")
    page.wait_for_selector(f"{WINDOWS} .stat-big:has-text('M')")
    window = page.locator(WINDOWS).first
    assert window.locator(".popup-iso").inner_text() == "GROUP"
    window.locator(".see-regions").click()
    page.wait_for_selector(".toast.show")
    assert "Austria, Belgium" in page.inner_text(".toast") and "27 countries" in window.inner_text()


def test_groups_stay_out_of_rankings_and_counts(open_app):
    page = open_app("#m=gdp&w=EUU,OED&k=top")
    page.wait_for_selector(".tool-rank svg text")
    text = page.inner_text(".tool-rank")
    assert "United States" in text and "OECD" not in text and "European Union" not in text


def test_members_are_combined_with_weights(open_app):
    """Internet users of the G7: weighted by population, and only for years when all seven have data."""
    rows = [{"countryiso3code": code, "date": str(year), "value": 90.0 if code == "USA" else 50.0, "countryname": ""}
            for code in GROUPS["G7"] + ["ESP", "CHN"] for year in range(2010, 2024) if not (code == "JPN" and year == 2023)]
    rows += [{"countryiso3code": "EUU", "date": "2023", "value": 77.7, "countryname": ""}]
    answer = lambda route: route.fulfill(json=[{}, rows], headers={"Access-Control-Allow-Origin": "*"})
    page = open_app("#m=IT.NET.USER.ZS&w=G7;EUU", before=lambda p: p.route("**/api.worldbank.org/**IT.NET.USER.ZS**", answer))
    page.wait_for_selector(f"{WINDOWS}:has-text('G7: average of its 7 members')")
    metrics = BUNDLED["metrics"]["population"]
    people = {code: metrics[code][2022 - metrics[code][0] + 1] for code in GROUPS["G7"]}
    expected = 50 + 40 * people["USA"] / sum(people.values())
    g7 = page.locator(WINDOWS, has_text="G7").first
    assert f"{expected:.1f}%" in g7.inner_text() and "2022" in g7.inner_text() and "2023" not in g7.inner_text()
    assert "weighted by population" in g7.locator(".source-names").get_attribute("title")
    published = page.locator(WINDOWS, has_text="European Union").first.inner_text()
    assert "77.7%" in published and "average of" not in published


def test_what_cannot_be_combined_says_so(open_app):
    rows = [{"countryiso3code": code, "date": str(year), "value": 30.0 + year % 5, "countryname": ""}
            for code in GROUPS["G7"] for year in range(2015, 2022)]
    answer = lambda route: route.fulfill(json=[{}, rows], headers={"Access-Control-Allow-Origin": "*"})
    page = open_app("#m=SI.POV.GINI&w=G7", charts=False, before=lambda p: p.route("**/api.worldbank.org/**GINI**", answer))
    page.wait_for_selector(f"{WINDOWS} .chart-empty:has-text('cannot be added up or averaged')")


def test_microstates_are_dots(open_app):
    page = open_app("#m=gdppc&w=ITA&r=-14.5,-36.0,1.00")
    wait_for_globe(page)
    left, _, right, _ = globe_box(page)
    radius = (right - left) / 2
    x, y = globe_centre(page)
    page.mouse.move(x, y)  # Malta, in the middle
    page.wait_for_selector("#globe-tooltip:has-text('Malta')")
    page.mouse.click(x, y)
    page.wait_for_selector(f"{WINDOWS} .popup-name:has-text('Malta')")
    page.wait_for_function("document.querySelectorAll('g.arc').length === 2")
    page.mouse.move(x, y - radius * 0.05)  # open sea, or Sicily: not Malta any more
    page.wait_for_timeout(200)
    assert "Malta" not in page.inner_text("#tt-name") or not page.locator("#globe-tooltip").is_visible()


def test_groups_on_phones(open_app):
    page = open_app("#m=gdppc&w=ITA", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page.locator(f"{WINDOWS} .popup-add").first.tap()
    page.locator(".ph-search-list .li-chip", has_text="Eurozone").tap()
    page.wait_for_selector(".cmp-row:has-text('Eurozone') .vl:has-text('$')")


def test_notes_explain_contested_and_calculated_figures(open_app):
    page = open_app("#m=population&w=CYP,EUU;ITA;VAT")
    page.wait_for_function("""document.querySelector('.popup-win .cmp-list').innerText.includes("452M")""")
    windows = page.locator(".popup-win")
    assert "quiet" in windows.nth(1).locator(".notes-btn").get_attribute("class")  # only a definition for Italy
    assert "quiet" not in windows.nth(0).locator(".notes-btn").get_attribute("class")
    assert windows.nth(2).locator(".source-line").inner_text().endswith("Source: UN")

    windows.nth(2).locator(".popup-close").click()  # it lies over the first one
    windows.nth(0).locator(".notes-btn").click()
    notes = page.locator(".notes-menu").inner_text()
    assert "Northern Cyprus" in notes and "UN projections for Cyprus: 0.3%" in notes
    page.keyboard.press("Escape")
    assert page.locator(".notes-menu").is_hidden()

    windows.nth(0).locator(".notes-btn").click()
    page.click(".notes-more")
    assert page.locator(".notes-menu").is_hidden()
    top = "document.querySelector('#help-data').getBoundingClientRect().top - document.querySelector('.help-win').getBoundingClientRect().top"
    assert 0 <= page.evaluate(top) < 600
    page.keyboard.press("Escape")

    windows.nth(0).locator(".popup-dl").click()
    with page.expect_download() as download:
        page.click(".dl-menu >> text=CSV data")
    csv = Path(download.value.path()).read_text(encoding="utf-8")
    assert "# Cyprus: The whole island" in csv and "# European Union: Published by the World Bank" in csv


def test_notes_on_regions(open_app):
    """The definition, the publisher's marks, what was left out, and notes on the country of a region."""
    page = open_app("#m=eu_unemployment&w=ITH5,ITC4,ITA;FRA")
    windows, notes = page.locator(".popup-win"), page.locator(".notes-menu")
    windows.nth(0).locator(".notes-btn").click()
    text = notes.inner_text()
    assert "People aged 15–74 who have no job" in text and "Eurostat, table lfst_r_lfu3rt (updated 20" in text
    assert notes.locator("a").first.get_attribute("href").endswith("/lfst_r_lfu3rt/default/table")
    assert "Lombardia, Italy\n" in text and text.count("Break in the series in") == 2  # once for places that share it
    page.keyboard.press("Escape")
    windows.nth(1).locator(".notes-btn").click()
    assert "Left out: 2012. The source has 25.1%" in notes.inner_text()
    page.keyboard.press("Escape")

    page.goto("about:blank")
    page = open_app("#m=oe_gdppc&w=IE05,IE06;US06")
    page.locator(".popup-win").nth(0).locator(".notes-btn").click()
    assert page.locator(".notes-menu").inner_text().count("multinational companies") == 1
    assert "quiet" in page.locator(".popup-win").nth(1).locator(".notes-btn").get_attribute("class")


def test_notes_on_phones(open_app):
    page = open_app("#m=gdppc&w=ASEAN,IRL", **PHONE)
    page.wait_for_function("document.querySelectorAll('.cmp-row .vl em').length >= 2 && !document.querySelector('.cmp-list').innerText.includes('no data')")
    page.locator(".popup-win .notes-btn").tap()
    panel = page.locator("#ph-panel")
    assert "average of its 11 members, weighted by population" in panel.inner_text() and "multinational" in panel.inner_text()
    panel.locator(".notes-more").tap()
    assert page.locator("#help-data").is_visible()


def test_definitions_errors_and_other_views_of_a_page(open_app):
    chart = next(c for c in OWID_CHARTS if c["slug"] == "co-emissions-per-capita")
    asked = []

    def before(page):
        rows = [f"entity,code,year,{chart['column']}", *(f"x,{code},{year},{value}" for code, year, value in (
            ("ITA", 2018, 5), ("ITA", 2019, 6), ("OMN", 2018, 15), ("OMN", 2019, 1), ("SXM", 1990, 600), ("SXM", 2000, 20),
            ("FRA", 2018, 5), ("DEU", 2018, 9), ("ESP", 2018, 5.5)))]
        page.route("**/co-emissions-per-capita.csv**", lambda route: route.fulfill(
            body="\n".join(rows), headers={"Access-Control-Allow-Origin": "*"}))
        page.on("request", lambda request: asked.append(request.url))

    page = open_app(f"#m={CO2}&w=ITA;OMN,SXM", before=before)
    page.wait_for_selector("#legend-title:text('CO₂ emissions per capita')")
    italy, islands = page.locator(f"{WINDOWS} .notes-btn").all()
    italy.click()
    notes = page.locator(".notes-menu")
    assert "Emissions from fossil fuels and industry, without land use, as countries report them." in notes.inner_text()
    assert notes.locator("a:has-text('Our World in Data')").first.get_attribute("href").endswith("/grapher/co-emissions-per-capita")
    page.keyboard.press("Escape")
    islands.click()
    assert "Left out: 2019. The source has almost no emissions from oil" in notes.inner_text()
    assert "Left out: 1990. The values before 1992" in notes.inner_text()
    page.keyboard.press("Escape")
    set_year(page, 2019)
    assert "15.0" in page.locator(".cmp-row:has-text('Oman')").inner_text()  # still the value of 2018

    page = open_app("#m=owid:oil-production-by-region&w=ITA", before=before)
    page.wait_for_selector("#legend-title:text('Oil production')")
    assert any("/fossil-fuels.csv?" in url and url.endswith("fuel=oil&metric=production&per_capita=total") for url in asked)


def test_years_without_an_event_count_as_zero(open_app):
    page = open_app("#m=owid:significant-earthquakes&w=ITA")
    page.wait_for_selector("#btn-indicator:has-text('arthquakes')")
    for year, value in ((1990, "1"), (2005, "0"), (2020, "2")):
        set_year(page, year)
        assert page.inner_text(".stat-big") == value
    page.locator(f"{WINDOWS} .notes-btn").click()
    assert "Years without an entry in the source count as zero" in page.locator(".notes-menu").inner_text()


def test_disputed_areas_are_striped_and_explained(open_app):
    page = open_app("#m=gdppc&w=ITA&r=13.5,-25,3")  # Western Sahara in the middle
    x, y = globe_centre(page)
    page.mouse.move(x, y)
    page.wait_for_selector("#globe-tooltip:has-text('Western Sahara')")
    tooltip = page.locator("#globe-tooltip").inner_text()
    assert "status not agreed" in tooltip and "Claimed by Morocco and by the Polisario Front" in tooltip
    # Stripes: light and dark along a short line, where a country has one colour
    colours = """([x, y]) => {
      const canvas = document.getElementById('globe'), scale = canvas.width / canvas.clientWidth;
      const { left, top } = canvas.getBoundingClientRect();
      const row = canvas.getContext('2d').getImageData((x - left) * scale, (y - top) * scale, 16 * scale, 1).data;
      return new Set(Array.from({ length: row.length / 4 }, (_, i) => Math.round(row[4 * i] / 24))).size;
    }"""
    wait_for_globe(page)
    assert page.evaluate(colours, [x, y]) >= 3
    page.mouse.click(x, y)
    page.wait_for_timeout(300)
    assert page.locator(WINDOWS).count() == 1  # nothing to open


def test_a_region_in_a_disputed_area_keeps_its_figures(open_app):
    page = open_app("#m=oe_population&w=IN01&r=-75.5,-33.9,8")
    page.wait_for_selector(f"{WINDOWS} .popup-name:has-text('Jammu and Kashmir')")
    wait_for_globe(page)
    page.mouse.move(*globe_centre(page))
    page.wait_for_selector("#globe-tooltip:has-text('Jammu and Kashmir')")
    tooltip = page.locator("#globe-tooltip").inner_text()
    assert "Status not agreed: administered by India, claimed by Pakistan" in tooltip and "No data" not in tooltip


def test_taps_on_disputed_areas_explain_them(open_app):
    page = open_app("#m=gdppc&w=ITA&r=13.5,-25,3", **PHONE)
    sheet_height(page)
    page.touchscreen.tap(*globe_centre(page))
    page.wait_for_selector(".toast.show:has-text('Western Sahara: status not agreed')")


def test_notes_say_how_borders_are_drawn(open_app):
    page = open_app("#m=population&w=TWN")
    page.locator(f"{WINDOWS} .notes-btn").click()
    notes = page.locator(".notes-menu").inner_text()
    assert "On the map" in notes and "part of China" in notes and "no opinion on the status" in notes
    page.click(".notes-more:has-text('borders')")
    assert page.locator("#help-borders").is_visible() and page.locator(".help-sources .stripes").count() == 1


def dark_pixels(page, x0, y0, x1, y1):
    """How much of a part of the globe, in shares of its radius from its centre, is outline."""
    wait_for_globe(page)
    return page.evaluate("""([x0, y0, x1, y1]) => {
      const canvas = document.getElementById('globe'), scale = canvas.width / canvas.clientWidth;
      const [x, y, r] = ['x', 'y', 'radius'].map(name => canvas.dataset[name] * scale);
      const { data } = canvas.getContext('2d').getImageData(x + x0 * r, y + y0 * r, (x1 - x0) * r, (y1 - y0) * r);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) dark += data[i] < 110 && data[i + 1] < 110 && data[i + 2] < 110;
      return dark;
    }""", [x0, y0, x1, y1])


def test_borders_are_drawn_around_disputed_areas_and_beyond_180_degrees(open_app):
    page = open_app("#m=fertility&w=ITA&r=-77,-34,3")  # Kashmir in the middle
    # Repeated patterns fail on some phones, and everything drawn after them is lost
    page.add_init_script("CanvasRenderingContext2D.prototype.createPattern = () => { throw new Error('no patterns'); }")
    page.reload()
    assert dark_pixels(page, -0.04, -0.04, 0.04, 0.04) > 40
    page = open_app("#m=fertility&w=ITA&r=175,-66,5")  # Russia's eastern end, at 185 degrees
    assert dark_pixels(page, -0.05, -0.05, 0.05, 0.05) > 15


def test_the_world_can_be_zoomed_in_further(open_app):
    page = open_app("#m=gdppc&w=ITA&r=-12.5,-42,99")
    wait_for_globe(page)
    radius = int(page.get_attribute("#globe", "data-radius"))
    page = open_app("#m=gdppc&w=ITA&r=-12.5,-42,1")
    wait_for_globe(page)
    assert round(radius / int(page.get_attribute("#globe", "data-radius"))) == 12


def test_borders_along_a_parallel_are_curved(open_app):
    """The border of Canada and the USA follows 49 degrees north; with too few points it is up to 0.8 degrees off."""
    page = open_app("#m=fertility&w=USA&r=109,-62,1", viewport={"width": 1440, "height": 1000})
    wait_for_globe(page)
    offset = page.evaluate("""() => {
      const canvas = document.getElementById('globe'), scale = canvas.width / canvas.clientWidth;
      const [x, y, r] = ['x', 'y', 'radius'].map(name => canvas.dataset[name] * scale);
      const { data } = canvas.getContext('2d').getImageData(x, y, 1, r * 0.5);
      const outline = [...Array(data.length / 4).keys()].filter(i => data[4 * i] > 130 && data[4 * i + 1] < 90);
      return outline[0] === undefined ? null : Math.asin((outline[0] + 1) / r) * 180 / Math.PI;
    }""")
    assert offset == pytest.approx(62 - 49, abs=0.35)


# Answers whose address contains window.slow arrive in quarters, each when the test asks for it
SLOW_DOWNLOADS = """
  const real = window.fetch;
  const waiting = [];
  const turn = () => new Promise(resolve => waiting.push(resolve));
  window.sendMore = () => waiting.length > 0 && (waiting.shift()(), true);
  window.fetch = async (url, options) => {
    if (!String(url).includes(window.slow)) return real(url, options);
    await turn();
    const body = new Uint8Array(await (await real(url, options)).arrayBuffer());
    let sent = 0;
    return new Response(new ReadableStream({
      async pull(stream) {
        if (sent) await turn();
        stream.enqueue(body.slice(body.length * sent / 4, body.length * (sent + 1) / 4));
        if (++sent === 4) stream.close();
      }
    }, { highWaterMark: 0 }));
  };
"""


def follow_progress(page):
    """What the progress bar says before and after each quarter of the download."""
    seen = []
    for _ in range(4):
        page.wait_for_selector("#init-banner .progress")
        page.wait_for_timeout(100)
        value = page.get_attribute("#init-banner .progress", "aria-valuenow")
        seen.append((value and int(value), page.inner_text(".progress-note")))
        page.wait_for_function("sendMore()")
    page.wait_for_selector("#init-banner", state="hidden")
    return seen


@pytest.mark.parametrize("options", [PHONE, {}], ids=["phone", "desktop"])
def test_downloads_show_their_progress(open_app, options):
    before = lambda page: page.add_init_script(f"window.slow = 'world-regions.json'; {SLOW_DOWNLOADS}")
    page = open_app("#m=oe_gdp&w=JPA", charts=False, before=before, **options)
    waiting, *shares = follow_progress(page)
    assert waiting == (None, "Waiting for the answer…")
    assert [value for value, _ in shares] == [25, 50, 75]
    assert [note for _, note in shares] == ["25%", "50%", "75%"]
    page.wait_for_selector(f"{WINDOWS} .series-line")


def test_progress_stays_clear_of_the_sheet(open_app):
    """A link opens the charts while the indicator is still downloading."""
    before = lambda page: page.add_init_script(f"window.slow = 'imf/debt.json'; {SLOW_DOWNLOADS}")
    page = open_app("#m=imf:debt&w=ITA", before=before, **PHONE)
    page.wait_for_timeout(700)
    banner, sheet = (page.locator(name).bounding_box() for name in ("#init-banner", "#ph-sheet"))
    assert banner["y"] > 0 and banner["y"] + banner["height"] < sheet["y"]
    follow_progress(page)


def test_progress_counts_the_rows_of_the_world_bank(open_app):
    rows = [{"countryiso3code": code, "date": str(year), "value": 5.0, "countryname": ""}
            for code in list(BUNDLED["names"])[:200] for year in range(2000, 2025)]

    def before(page):
        page.route("**/api.worldbank.org/**SL.UEM**", lambda route: route.fulfill(
            body=json.dumps([{"total": len(rows)}, rows], separators=(",", ":")), headers={"Access-Control-Allow-Origin": "*"}))
        page.add_init_script(f"window.slow = 'SL.UEM.TOTL.ZS?format=json&per_page'; {SLOW_DOWNLOADS}")

    page = open_app("#m=SL.UEM.TOTL.ZS&w=ITA", charts=False, before=before)
    assert [value for value, _ in follow_progress(page)] == [None, 25, 50, 75]
    page.wait_for_selector("#btn-indicator:has-text('Unemployment')")


def test_running_totals_stay_in_years_without_a_new_value(open_app):
    """Objects launched into space: the source has a row only for years with a launch."""
    page = open_app("#m=owid:cumulative-number-of-objects-launched-into-outer-space&w=ITA")
    page.wait_for_selector("#btn-indicator:has-text('Objects launched')")
    assert page.inner_text(".stat-big") == "2"  # fake_owid: 1 in 1990, 0 in 2010, 2 in 2020
    for year, value in ((2005, "1"), (2019, "0"), (2021, "2")):
        set_year(page, year)
        assert page.inner_text(".stat-big") == value


LESSONS = {  # what each lesson leaves on screen
    "compare": "w=KOR,ITA",
    "groups": "w=ITA,EUU,ASEAN",
    "charts": "w=ITA&b=fertility,gdppc,1,0,1&k=top&dist=1",
    "years": "m=gdppc&w=ITA&k=top",
    "regions": "m=gdppc&w=ITA&",
    "indicators": "m=imf:debt&w=ITA&",
    "save": "m=gdppc&w=ITA&k=top",
}
SHOWN = """() => [...document.querySelectorAll('.popup-win')].filter(win => win.style.display !== 'none')
    .map(win => [win.className.replace(/ ?(drop-target|merging)/g, ''), win.style.left, win.style.top, win.style.width, win.querySelector('.popup-name').textContent].join())"""


def play_faster(page):
    page.add_init_script("window.lessonPace = 0.35")


def start_lesson(page, lesson):
    page.evaluate("document.querySelector('#help').classList.add('open')")
    page.click(f"#guide-list [data-lesson={lesson}]")


def lesson_is(page, state):
    page.wait_for_selector(f".guide[data-state='{state}']", state="attached", timeout=60000)


@pytest.mark.parametrize("options", [{}, PHONE], ids=["desktop", "phone"])
@pytest.mark.parametrize("lesson", LESSONS)
def test_lessons_reach_their_end(open_app, lesson, options):
    """A lesson presses the real buttons: if one of them moves or changes, this fails."""
    page = open_app("#m=lifeexp&w=FRA;USA,CHN&y=2000&k=top", before=play_faster, **options)
    page.wait_for_selector(".tool-rank g.rk", state="attached")
    before = page.evaluate(SHOWN)
    start_lesson(page, lesson)
    lesson_is(page, "done")
    page.wait_for_function("view => decodeURIComponent(location.hash).includes(view)", arg=LESSONS[lesson])
    # The charts of before come back where they were, with their indicator and year
    page.click(".guide-buttons button:text-is('Back to my charts')")
    page.wait_for_function("location.hash.startsWith('#m=lifeexp&y=2000&w=FRA;USA,CHN&k=top')")
    assert page.evaluate(SHOWN) == before


def test_there_is_a_lesson_for_every_entry(open_app):
    page = open_app()
    assert page.locator("#guide-list [data-lesson]").evaluate_all("rows => rows.map(row => row.dataset.lesson)") == list(LESSONS)


@pytest.mark.parametrize("options, moment", [({}, 2600), (PHONE, 2900)], ids=["desktop", "phone"])
def test_a_lesson_can_be_stopped_while_a_chart_is_held(open_app, options, moment):
    page = open_app("#m=gdp&w=FRA;USA", **options)
    before = page.evaluate(SHOWN)
    start_lesson(page, "compare")
    page.wait_for_timeout(moment)
    page.keyboard.press("Escape")
    lesson_is(page, "")
    page.wait_for_function("location.hash.startsWith('#m=gdp&w=FRA;USA&')")
    assert page.evaluate(SHOWN) == before
    assert page.locator(".lifting, .lifted, .merging, .drop-target").count() == 0


def test_lessons_need_an_upright_phone(open_app):
    page = open_app("#m=gdp&w=FRA", **{**PHONE, "viewport": {"width": 780, "height": 384}})
    start_lesson(page, "years")
    page.wait_for_selector(".toast.show:has-text('upright')")
    assert page.locator(".guide").is_hidden() and page.locator("#help").is_visible()


def test_a_lesson_can_be_stopped_in_the_regions(open_app):
    page = open_app("#m=gdp&w=FRA;USA", before=play_faster)
    before, entries = page.evaluate(SHOWN), page.evaluate("history.length")
    start_lesson(page, "regions")
    page.wait_for_selector(".stage.regions")
    page.wait_for_selector(".popup-name:text('Toscana')")
    page.click(".guide-head .popup-close")
    page.wait_for_function("location.hash.startsWith('#m=gdp&w=FRA;USA&')")
    page.wait_for_selector(".stage:not(.regions)")
    assert page.evaluate(SHOWN) == before
    assert page.locator(".popup-win").count() == 2 and page.evaluate("history.length") == entries


def test_lessons_leave_stars_and_choices_alone(open_app):
    own = "{'orbis.starred': '{\"countries\":[\"lifeexp\",\"gdppc\"]}', 'orbis.save': '{\"theme\":\"dark\"}'}"
    stored = "['orbis.starred', 'orbis.save'].map(key => localStorage.getItem(key))"

    def before(page):
        play_faster(page)
        page.add_init_script(f"Object.entries({own}).forEach(([key, value]) => localStorage.setItem(key, value))")
    page = open_app("#m=lifeexp&w=FRA", before=before)
    mine, tabs = page.evaluate(stored), page.locator(".metric-tab").all_inner_texts()
    for lesson in ("indicators", "save"):
        start_lesson(page, lesson)
        lesson_is(page, "done")
        assert page.evaluate(stored) == mine
        page.click(".guide-buttons button:text-is('Back to my charts')")
        page.wait_for_function("location.hash.startsWith('#m=lifeexp&w=FRA&')")
        assert page.locator(".metric-tab").all_inner_texts() == tabs
    # Whoever keeps the view keeps its new star too
    start_lesson(page, "indicators")
    lesson_is(page, "done")
    page.click(".guide-buttons button:text-is('Keep this view')")
    page.wait_for_function("JSON.parse(localStorage.getItem('orbis.starred')).countries.join() === 'lifeexp,gdppc,imf:debt'")


def test_a_lesson_can_be_kept_and_taken_back(open_app):
    """Also from a map of regions, which has no groups of countries."""
    page = open_app("#m=oe_gdppc&w=US06;US48,US36", charts=False, before=play_faster)
    page.wait_for_selector(".popup-name:text('California')")
    before = page.evaluate(SHOWN)
    start_lesson(page, "groups")
    lesson_is(page, "done")
    page.click(".guide-buttons button:text-is('Keep this view')")
    page.wait_for_selector(".guide", state="hidden")
    [shown] = page.evaluate(SHOWN)
    assert shown.endswith("Italy · European Union · ASEAN")
    page.click(".toast button:text-is('Bring them back')")
    page.wait_for_function("location.hash.startsWith('#m=oe_gdppc&w=US06;US48,US36')")
    assert page.evaluate(SHOWN) == before


def test_new_visitors_are_offered_the_guide_until_they_close_it(open_app):
    page = open_app(before=lambda page: page.add_init_script("Object.defineProperty(navigator, 'webdriver', { get: () => false })"))
    page.click(".guide-hint.show [aria-label='Close']")
    page.reload()
    page.wait_for_selector(".series-line")
    page.wait_for_timeout(3000)
    assert page.locator(".guide-hint.show").count() == 0
