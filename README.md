# orbis.exe

An interactive 3D globe of world indicators since 1960. **[Open the app](https://henvezz95.github.io/orbis/)**

![orbis.exe](site/og-image.png)

- GDP, GDP per capita, fertility, child mortality, life expectancy, HDI and median age, plus about 1,500 World Bank indicators and over 550 from Our World in Data: climate, energy, food and harvests, forests, causes of death, vaccines, democracy, religion, wars and more
- The (i) under a chart says what an indicator measures, how the figures were made and which errors of the source were left out
- Public finances from the IMF: debt, deficit, spending, revenue and interest, with recorded years only
- About 740 states, provinces and regions of 56 countries with 17 OECD indicators, and 300 smaller European regions with 12 from Eurostat, each comparable with its country
- Two lists organise everything: the places (the world, the world's regions, Europe's regions, one country's regions) and the indicators, grouped by theme. Star the indicators you use; one search finds places and indicators together
- The indicator and the year stay the same when you change place, for example from the United States to its 51 states
- Every chart, image and CSV file credits its source, with a link to the publisher
- Chart windows that dock like on a desktop: half the screen at an edge, a quarter in a corner, all of it at the top; or all charts arranged side by side, with the globe in the remaining space
- On phones, and tablets under 1000 px of width: a full-screen globe with a resizable sheet of charts (swipe between them, hold one to merge or move it), full screen and home-screen install
- Compare up to 8 countries, or groups such as the EU, G7, BRICS and ASEAN, with 3D arcs linking each country to its chart
- Microstates and small islands as dots you can click
- Gapminder-style bubble chart with trend line and R², and a bar chart race, animated over time
- Wars, famines and economic crises marked on the charts
- PNG and CSV export, videos (MP4 or GIF) of the bubble chart and the rankings made in the browser, and links that restore the exact view

The name comes from *Theatrum Orbis Terrarum* (1570), Abraham Ortelius's atlas.

## Development

Building needs only Python 3.10+, with no packages to install:

```sh
python scripts/build.py --serve   # http://localhost:8000, rebuilds on change
```

The result is `dist/index.html`, a single page with the code and data inside, plus files that are
downloaded only when needed: one for each list of regions (`regions.json`, `world-regions.json`) and
one for each further indicator (`world-regions/`, `imf/`). It loads d3, earcut and the country shapes from a CDN. Every push to `main` is tested and deployed to GitHub Pages.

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
| `data/regions.json`, `data/region_map.json` | European regions: data and boundaries (generated) |
| `data/world_regions.json`, `data/world_region_map.json` | The world's regions: data and boundaries (generated) |
| `data/groups.json`, `data/small_places.json` | Groups of countries that can join a comparison, and places shown as dots (edit by hand) |
| `data/group_values.json`, `data/group_rules.json`, `data/group_ages.json` | Figures of the groups, and how to combine their members (generated) |
| `data/notes.json` | Notes behind the "i" under a chart: contested, joined or calculated figures (edit by hand, always with a source) |
| `data/world_bank_notes.json` | The World Bank's remarks on single countries, for the same notes (generated) |
| `data/imf.json`, `data/un.json` | Public finances, and what the World Bank does not have, such as the figures for Taiwan (generated) |
| `data/indicators.json`, `data/owid_catalogue.json` | Data snapshot and chart details (generated) |
| `scripts/` | Build, download and data preparation |

The JS files share one scope, so there are no imports. To add a built-in indicator, add its
source in `scripts/fetch_data.py` and `scripts/prepare_data.py`, then an entry with its theme in
`src/js/03_metrics.js`. New data should become a line in one of the two lists
(`src/js/32_places_and_indicators.js`), not a new button.

The globe is a canvas (`src/js/07_globe_canvas.js`). While it moves, the graphics chip draws it with
WebGL (`07_globe_webgl.js`); without WebGL, the canvas does both. On phones, charts more than a screen
away are redrawn later (`16_window_refresh.js`): redraw charts through `whenNear()`.

GitHub Pages allows about 100 GB of downloads a month, so weight matters. The page is about 0.55 MB
compressed; larger data belongs in a file of its own, downloaded when someone opens it.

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
pytest
```

### Refreshing the data

The `Refresh data` workflow does this on the 3rd of every month. It publishes only if the
new data is consistent with the old and all tests pass. To run it by hand:

```sh
python scripts/fetch_data.py      # downloads to raw/, takes a few minutes
python scripts/prepare_data.py    # rewrites data/indicators.json
python scripts/prepare_groups.py  # the same for groups of countries, rewrites data/group_values.json
python scripts/prepare_owid.py    # checks every chart, rewrites data/owid_catalogue.json
python scripts/prepare_regions.py # downloads regional data, rewrites data/regions.json
python scripts/prepare_world_regions.py # the same from the OECD, rewrites data/world_regions.json
```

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
OECD changes its regions; the second needs shapely and Node.js. Errors found in the OECD tables are
listed, with the reason, in `scripts/prepare_world_regions.py`.

## Data and credits

| Source | Used for | Licence |
| --- | --- | --- |
| [World Bank](https://databank.worldbank.org/source/world-development-indicators) | World Development Indicators | [CC BY 4.0](https://data.worldbank.org/summary-terms-of-use) |
| [Our World in Data](https://ourworldindata.org) | Selected charts, and the UN IGME, Gapminder, UN and UNDP figures | CC BY 4.0; original sources are named in the app |
| [IMF](https://data.imf.org/en/datasets/IMF.RES:WEO) | *World Economic Outlook* and *Public Finances in Modern History* | [Free with attribution](https://www.imf.org/en/about/copyright-and-terms); commercial use needs permission |
| [UNDP](https://hdr.undp.org) | Human Development Index | [CC BY 3.0 IGO](https://hdr.undp.org/copyright-and-terms-use) |
| [United Nations](https://population.un.org/wpp/) | World Population Prospects | CC BY 3.0 IGO |
| [Eurostat](https://ec.europa.eu/eurostat) | European regions | [CC BY 4.0](https://ec.europa.eu/eurostat/help/copyright-notice) |
| [OECD](https://www.oecd.org/en/topics/regions-cities-and-local-statistics) | The world's regions (*Regions, Cities and Local Areas* database) | [Free to use with attribution](https://www.oecd.org/en/about/terms-conditions.html); adapted, not an official OECD view |
| [World Bank Official Boundaries](https://datacatalog.worldbank.org/search/dataset/0038272/world-bank-official-boundaries) | Countries and disputed areas; adapted | CC BY 4.0 |
| [Natural Earth](https://www.naturalearthdata.com) | Regions outside Europe, Antarctica, southern Kuril Islands | Public domain |
| [geoBoundaries](https://www.geoboundaries.org) | Costa Rica, and part of Indonesia (BPS, WFP and OCHA) | Public domain; CC BY 3.0 IGO |
| [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco/geodata/statistical-units) | Region boundaries, © EuroGeographics for the administrative boundaries | Non-commercial use only |

The MIT licence covers the code, not the data. The event list was compiled by hand and is not
exhaustive; a marker means an anomaly happened during an event, not that the event caused it.

Built with AI assistance (Claude).
