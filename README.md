# Orbis Terrarum — World Indicators Atlas

[![Build, test and deploy](https://github.com/Henvezz95/orbis/actions/workflows/deploy.yml/badge.svg)](https://github.com/Henvezz95/orbis/actions/workflows/deploy.yml)
[![Refresh data](https://github.com/Henvezz95/orbis/actions/workflows/refresh-data.yml/badge.svg)](https://github.com/Henvezz95/orbis/actions/workflows/refresh-data.yml)
[![Update README media](https://github.com/Henvezz95/orbis/actions/workflows/update-media.yml/badge.svg)](https://github.com/Henvezz95/orbis/actions/workflows/update-media.yml)

An interactive 3D globe and atlas of 2,000+ indicators for the world's countries, and almost 200 for the regions inside them. **[Open the app →](https://henvezz95.github.io/orbis/)**

![Orbis Terrarum](site/og-image.png)

**Try a live view:**
[Gapminder bubble chart](https://henvezz95.github.io/orbis/#m=gdppc&w=ITA,KOR,CHN,USA,IND&b=lifeexp,gdppc,1,0,1) ·
[GDP bar chart race](https://henvezz95.github.io/orbis/#m=gdp&k=top) ·
[US states GDP/capita](https://henvezz95.github.io/orbis/#m=oe_gdppc&w=US06;US48,US36,USA&r=97,-39,2.8) ·
[Europe's regions](https://henvezz95.github.io/orbis/#m=eu_gdp&w=ITC4;FR10,DE21,ES51&r=-10,-48,3.2) ·
[Hot days around the world](https://henvezz95.github.io/orbis/#m=oe_hot_days&w=US48,ITH5,ES61) ·
[Young adults with a degree in Europe](https://henvezz95.github.io/orbis/#m=eu_degree_young&r=-12,-50,3.2) ·
[G7 public debt (IMF)](https://henvezz95.github.io/orbis/#m=imf:debt&w=ITA,JPN,USA,FRA,DEU,GBR,CAN) ·
[EU vs USA vs China vs India (PPP)](https://henvezz95.github.io/orbis/#m=gdp&g=ppp&w=EUU,USA,CHN,IND)

## What it does

### Data & coverage
- **2,000+ indicators since 1960:** built-in GDP (nominal, real and PPP), GDP per capita, fertility, child mortality, life expectancy, HDI, median age and population, plus ~1,500 World Bank WDI indicators and 550+ charts from Our World in Data (climate, energy, food and harvests, forests, causes of death, vaccines, democracy, religion, wars and more)
- **Public finances from the IMF:** public debt, deficit, spending, revenue and interest, with recorded years only
- **The world's regions:** 76 OECD indicators for ~740 states, provinces and regions in 56 countries: the economy and what each region lives on, work, education, health, population, crime, and a climate section with temperature, hot days, heat stress, rain, soil moisture, fires, emissions, electricity and waste
- **Europe's regions:** 119 Eurostat indicators for ~300 smaller regions, among them pay and working hours, poverty and housing costs, causes of death, doctors and hospital beds, internet use, crime, cars and flights, tourism, land use and farm animals
- **One place, three levels:** a region compares directly with others and with its country, and the same indicator stays selected when you go from countries to regions, wherever both have it
- **Countries, microstates and blocs:** compare up to 8 places or groups (EU, Eurozone, G7, BRICS, ASEAN, OECD, NATO, continents, income groups), with microstates and small islands rendered as clickable dots

### Views & charts
- **Desktop windowing:** floating chart windows with 3D arcs linking each place to its chart, edge/corner docking (half, quarter, full screen), or side-by-side auto-arrangement beside the globe
- **Gapminder bubble chart & bar chart race:** scatter any two indicators (with population-sized bubbles, trails, trend line and R²) or animate rankings over time, for the whole world, one region or the larger countries
- **Distribution & transforms:** a strip plot of every place by region with medians, comparisons indexed to 100, shares of the world total, and zoom by dragging over the years
- **Flat map & dark theme:** switch the globe to a flat Equal Earth map, and the whole atlas to dark colours
- **Unified navigation:** two lists organise places and indicators by theme, with starred shortcuts and one search box that finds countries, regions, groups and indicators together; indicator and year stay in sync when switching between a country and its regions
- **Mobile & tablet layout:** on phones and tablets under 1,000 px wide, a full-screen globe with a resizable bottom sheet of charts (swipe between cards, hold one to merge or reorder) and home-screen install (PWA)

![Subnational regions: US states GDP per capita](docs/media/regions.png)

| Animated bubble chart (GIF export) | Phone layout |
| :---: | :---: |
| ![Animated bubble chart exported as GIF](docs/media/bubble-chart.gif) | <img src="docs/media/mobile.png" alt="Phone layout" width="300" /> |

### Data integrity
- **An `(i)` for every indicator, at every level:** what it measures, where it comes from (with a link to the table), how group or gap-filled figures were computed, and what disputed borders mean for the numbers. For regions it also gives the publisher's remarks on single years, such as a break in the series or an estimate
- **Errors left out, not hidden:** new data is compared with other sources, with its own country and with the years around it. Regions swapped in a table, figures in the wrong unit or zeros that stand for "missing" are removed, and the `(i)` says which years and why
- **Recorded years only:** silent UN population projections and IMF forecasts are stripped out rather than plotted as history
- **Historical context:** wars, famines, disasters and global shocks are marked on the charts alongside detected single-year anomalies

### Guide
- **Lessons in the app itself:** at the top of Help, a drawn hand shows how to combine charts, add groups such as the EU or ASEAN, open the other charts, move through the years, go from countries to regions, star indicators, and save or share. It uses the real buttons, so it always matches the app; afterwards, keep the result or go back to your own charts

### Export & sharing
- **Images, data & video:** save any chart as PNG, JPG or SVG, or its data as CSV, always with its sources, and render MP4 or GIF animations of bubble charts, bar chart races and distributions directly in the browser — nothing is uploaded. One window for all formats: shape (16:9, 4:3, 1:1, 9:16), size up to 4K, light or dark theme and a transparent background are up to you, and the chart is redrawn for them. The map can be saved the same way, or embedded in another site. The same window gives a link that opens only that chart, or only the map
- **Exact shareable links:** every view (indicator, GDP measure, year, open/docked charts, globe rotation and zoom) is encoded in the URL hash

The name comes from *Theatrum Orbis Terrarum* ("Theatre of the World", 1570), Abraham Ortelius's atlas, considered the first modern atlas.

---

## Development

Building needs only Python 3.10+, with no packages to install:

```sh
python scripts/build.py --serve   # http://localhost:8000, rebuilds on change
```

The result is `dist/index.html`, a single page with the code, embedded country shapes and core data snapshot inside, plus files that are downloaded only when needed: the list of indicators (`catalogue.json`), real and PPP GDP (`metrics/`), one for each map of regions with its main indicators (`regions.json`, `world-regions.json`), one for each other regional indicator (`regions/`, `world-regions/`), and the figures of the IMF, the UN and the groups (`imf/`, `un/`, `groups.json`). External libraries (`d3`, `topojson-client`, plus `earcut` for WebGL and `mp4-muxer` / `gifenc` for video export) are loaded from jsDelivr. Every push to `main` is tested and deployed to GitHub Pages.

| Path | Contents |
| --- | --- |
| `src/index.html` | Page markup |
| `src/css/`, `src/js/` | Styles and code by feature, joined in file-name order |
| `data/events.json` | Wars, crises and other events (edit by hand) |
| `data/countries.json` | Country codes and display names (edit by hand) |
| `data/world_map.json` | Shapes of the countries and of disputed areas (generated) |
| `data/disputed_areas.json` | Areas whose status is not agreed: names and claims (edit by hand) |
| `data/owid_charts.json` | Our World in Data charts in the indicator list (edit by hand) |
| `data/owid_review.csv` | The other charts: which are already in the app under another name, and why the rest is not |
| `data/region_names.json`, `data/world_region_names.json` | Short names and other search terms for regions (edit by hand) |
| `data/world_region_shapes.json` | Which map shapes make up each OECD region (edit by hand) |
| `data/eurostat_indicators.json`, `data/oecd_indicators.json` | The regional indicators, one line each: table, checks, errors left out and the text behind the `(i)` (edit by hand) |
| `data/regions/`, `data/world_regions/` | Their figures, one file per indicator (generated) |
| `data/regions.json`, `data/region_map.json` | European regions: names and boundaries (generated) |
| `data/world_regions.json`, `data/world_region_map.json` | The world's regions: names, currency conversions and boundaries (generated) |
| `data/groups.json`, `data/small_places.json` | Groups of countries that can join a comparison, and places shown as dots (edit by hand) |
| `data/group_values.json`, `data/group_rules.json`, `data/group_ages.json` | Figures of the groups, and how to combine their members (generated) |
| `data/notes.json` | Notes behind the `(i)` under a chart: contested, joined or calculated figures (edit by hand, always with a source) |
| `data/world_bank_notes.json` | The World Bank's remarks on single countries, for the same notes (generated) |
| `data/imf.json`, `data/un.json` | Public finances, and what the World Bank does not have, such as the figures for Taiwan (generated) |
| `data/indicators.json`, `data/owid_catalogue.json` | Data snapshot and chart details (generated) |
| `scripts/` | Build, download, data preparation and media rendering |
| `site/lib/` | Copies of the libraries (d3, topojson-client, earcut, mp4-muxer, gifenc), for when jsDelivr does not answer. For a new version, change its number in the code and replace the copy |
| `site/`, `docs/media/` | Service worker, PWA icons, Open Graph image (`site/og-image.png`) and README previews (`docs/media/`) |

The JS files share one scope, so there are no imports; the build stops if two of them declare the same name. To add a built-in indicator, add its
source in `scripts/fetch_data.py` and `scripts/prepare_data.py`, then an entry with its theme in
`src/js/03_metrics.js`. Regional indicators need no code (see [Regional indicators](#regional-indicators)). New data should become a line in one of the two lists
(`src/js/32_places_and_indicators.js`), not a new button.

The globe is a canvas (`src/js/07_globe_canvas.js`). While it moves, the graphics chip draws it with
WebGL (`07_globe_webgl.js`); without WebGL, the canvas does both. On phones, charts more than a screen
away are redrawn later (`16_window_refresh.js`): redraw charts through `whenNear()`.

The guide (`src/js/37_guide.js`) is a list of lessons, each with captions and what the hand does meanwhile,
such as `hand.press(...)`. To add one, write its steps for both layouts and its result in `LESSONS` in
`tests/test_app.py`: the tests play every lesson to its end, on a computer and on a phone.

GitHub Pages allows about 100 GB of downloads a month, so weight matters. The page is about 0.42 MB
gzipped (~1.4 MB raw); the maps of Europe's and the world's regions add 0.14 and 0.28 MB when opened, and each
regional indicator 10 to 80 KB. Larger data belongs in a file of its own, downloaded when someone opens it.
The page asks for each file by the fingerprint of its content (`?v=...`), and `site/sw.js` keeps it for
the next visit: a corrected figure reaches everyone at once, and an unchanged file is not downloaded again.

Colours have names in `src/css/01_base.css`; `19_dark.css` gives the same names other values. Use
`var(--name)` in styles and charts, never a fixed colour. Pictures and videos are drawn again in the theme chosen for them (`20_pictures.js`).

### Borders

All three maps follow the same rules (`scripts/borders.py`, explained in the app under Help and sources):

1. A place has a shape or a dot of its own if the sources publish figures for it. So Taiwan is
   separate, although the World Bank draws it as part of China.
2. Borders are those of the World Bank's Official Boundaries.
3. Areas whose status the World Bank lists as undetermined are striped and belong to no country.

The maps express no opinion on the status of any territory. To rebuild them (needs Node.js and
`pip install shapely`; the first run downloads 160 MB):

```sh
python scripts/prepare_world_map.py
python scripts/prepare_region_map.py        # Europe's regions
python scripts/prepare_world_region_map.py  # the OECD's regions
```

What a chart says about the borders of a place is in `data/notes.json`, under `borders`.

### Tests

```sh
pip install -r requirements-dev.txt
playwright install chromium
pytest        # or, faster: pytest -n 4 (four at a time)
```

### README media & Open Graph image

`site/og-image.png` and the previews in `docs/media/` (`regions.png`, `mobile.png`, `bubble-chart.gif`) are generated automatically from the built app using Playwright:

```sh
python scripts/render_media.py              # regenerate all screenshots and GIF
python scripts/render_media.py --only og    # or a subset: og, regions, mobile, gif
```

In CI, `.github/workflows/update-media.yml` regenerates and commits them whenever `src/` or map/event files change on `main`, and `.github/workflows/refresh-data.yml` regenerates them alongside monthly data refreshes.

### Refreshing the data

The `Refresh data` workflow does this on the 3rd of every month. It publishes only if the
new data is consistent with the old and all tests pass. To run it by hand:

```sh
python scripts/fetch_data.py      # downloads to raw/, takes a few minutes
python scripts/prepare_data.py    # rewrites data/indicators.json
python scripts/prepare_groups.py  # the same for groups of countries, rewrites data/group_values.json
python scripts/prepare_owid.py    # checks every chart, rewrites data/owid_catalogue.json
python scripts/prepare_regions.py # Eurostat's regional indicators, rewrites data/regions/
python scripts/prepare_world_regions.py # the OECD's, rewrites data/world_regions/
```

The last two take names of indicators, to download only those: `python scripts/prepare_regions.py eu_beds`.
If a table cannot be downloaded or looks wrong, its indicators keep the file they have; if that happens to
more than a tenth of them, the refresh stops.

### Regional indicators

Every indicator of Europe's regions (Eurostat) and of the world's regions (OECD) is a line in
`data/eurostat_indicators.json` or `data/oecd_indicators.json`. To add one:

1. Write its line: the table and the selection, the possible values (`limits`), its name, theme, group and
   unit, and what it measures (`about`, the text behind the `(i)`). `world` and `oecd` name the same indicator
   for countries and in the other list. All fields are explained at the top of `scripts/region_data.py`.
2. Download it with `prepare_regions.py` or `prepare_world_regions.py` and its key.
3. Look for errors: `python scripts/review_regions.py <key>` lists values far from the years around them,
   whole countries that jump, regions that change places in one year, national figures outside those of their
   own regions, and countries far from all others. Many are real (a pandemic, a heat wave, a census): check
   them against another source before leaving anything out.
4. Compare it with the others: `python scripts/audit_regions.py` tests all regional data together. It looks for
   regions with other figures at Eurostat than at the OECD, figures that do not add up, indicators that go
   together everywhere but in one country, a year out of line in a whole country, straight lines (projections),
   countries without a trace of the pandemic, and digits that look made up by hand (last digits, Benford's law).
5. What is wrong goes to `leave_out`, with the places, the years and the reason, which the app shows.
   An error with a known cause and an exact remedy can go to `correct` instead, with the number to multiply by.
   Today that is only Bulgaria's real and PPP GDP and its productivity, which the OECD's tables halve since the
   change to the euro. Each refresh checks if the source still has the error, and stops correcting it if not.

Its figures get a file of their own, so a new indicator does not make the page heavier. Indicators with fewer than
200 (Eurostat) or 300 (OECD) regions are refused.

Our World in Data has thousands of charts, many of them a World Bank indicator under another name.
`scripts/review_owid.py` compares their values with everything in the app and writes what it finds to
`data/owid_review.csv`; why a new one is not in the app is noted there by hand, in the last column.
To add one, give it a line in `data/owid_charts.json` and run `scripts/prepare_owid.py`. The same line
says which values are errors of the source (`limits`, `leave_out`) and which notes to show (`notes`,
from `about` in `data/notes.json`); the comment above `COPIED` in the script explains every field.

The app shows recorded years only. For many countries the World Bank continues its population figures
with UN projections, without marking them; `scripts/un_projections.py` finds them by comparing with the
UN's own file, and they are left out of the snapshot and of the live downloads. After a new edition of
the UN's World Population Prospects the refresh prints a warning: then update `UN_EDITION` there.

Groups of countries (the EU, ASEAN...) use the World Bank's own figure, then one from the IMF or from
the charts of Our World in Data. Otherwise their members are combined, only for years when all have data: here for the
built-in indicators, in the browser for the others (`src/js/04_groups.js`).
`scripts/prepare_group_rules.py` works out how to combine each World Bank indicator and tests it on the
groups the World Bank does publish; run it by hand when indicators are added. After a change of members
in `data/groups.json`, run `scripts/prepare_group_ages.py` and `scripts/prepare_groups.py`.
A published total keeps the years with UN projections if they concern less than 1% of the group's people
(`MAX_PROJECTED`): in the EU, only Cyprus.

Disputed territories stay as each source counts them; `data/notes.json` says what a figure covers.
`scripts/prepare_notes.py` collects the World Bank's own remarks (exchange rates, PPP estimates, joined
populations); run it by hand with a new edition of its data.

Where the World Bank has no figures, those of the IMF (GDP, inflation, growth...) and of the UN
(population, health) are used, if the two agree in the nearest years. `data/indicators.json` lists these
places and years under `filled`; the credits and the notes in the app follow from it.
`scripts/prepare_un.py` is only needed for a new edition of the UN's figures.

The IMF's figures are not part of the monthly refresh: its World Economic Outlook appears in April and
October, and the IMF asks for permission before regular automatic downloads. After a new edition, run
`python scripts/prepare_imf.py`, then `prepare_data.py` and `prepare_groups.py`. It drops every year after the last one the IMF marks as recorded.

`scripts/prepare_region_map.py` is only needed when Eurostat publishes a new NUTS version
(region boundaries change about every three years), and `scripts/prepare_world_region_map.py` when the
OECD changes its regions; the second needs shapely and Node.js.

## Data and credits

| Source | Used for | Licence |
| --- | --- | --- |
| [World Bank](https://databank.worldbank.org/source/world-development-indicators) | World Development Indicators | [CC BY 4.0](https://data.worldbank.org/summary-terms-of-use) |
| [Our World in Data](https://ourworldindata.org) | Selected charts, and the UN IGME, Gapminder, UN and UNDP figures | CC BY 4.0; original sources are named in the app |
| [IMF](https://data.imf.org/en/datasets/IMF.RES:WEO) | *World Economic Outlook* and *Public Finances in Modern History* | [Free with attribution](https://www.imf.org/en/about/copyright-and-terms); commercial use needs permission |
| [UNDP](https://hdr.undp.org) | Human Development Index | [CC BY 3.0 IGO](https://hdr.undp.org/copyright-and-terms-use) |
| [United Nations](https://population.un.org/wpp/) | World Population Prospects | CC BY 3.0 IGO |
| [Eurostat](https://ec.europa.eu/eurostat) | Europe's regions: 119 indicators from 64 tables | [CC BY 4.0](https://ec.europa.eu/eurostat/help/copyright-notice) |
| [OECD](https://www.oecd.org/en/topics/regions-cities-and-local-statistics) | The world's regions: 76 indicators from 36 tables of the *Regions, Cities and Local Areas* database | [Free to use with attribution](https://www.oecd.org/en/about/terms-conditions.html); adapted, not an official OECD view |
| [World Bank Official Boundaries](https://datacatalog.worldbank.org/search/dataset/0038272/world-bank-official-boundaries) | Countries and disputed areas; adapted | CC BY 4.0 |
| [Natural Earth](https://www.naturalearthdata.com) | Regions outside Europe, Antarctica, southern Kuril Islands | Public domain |
| [geoBoundaries](https://www.geoboundaries.org) | Costa Rica, and part of Indonesia (BPS, WFP and OCHA) | Public domain; CC BY 3.0 IGO |
| [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco/geodata/statistical-units) | Region boundaries, © EuroGeographics for the administrative boundaries | Non-commercial use only |

The MIT licence covers the code, not the data. The event list was compiled by hand and is not
exhaustive; a marker means an anomaly happened during an event, not that the event caused it.

Built with AI assistance (Claude).
