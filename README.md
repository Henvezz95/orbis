# orbis.exe

An interactive 3D globe of world indicators since 1960. **[Open the app](https://henvezz95.github.io/orbis/)**

![orbis.exe](site/og-image.png)

- GDP, GDP per capita, fertility, child mortality, life expectancy, HDI and median age, plus about 1,500 World Bank indicators and a checked selection of Our World in Data charts (CO₂, energy, democracy, happiness and more)
- About 300 European regions with 12 Eurostat indicators, each comparable with its country and the EU average
- On phones: a full-screen globe with a resizable sheet of charts (swipe between them, hold one to merge or move it), full screen and home-screen install
- Compare up to 8 countries, with 3D arcs linking each one to its chart
- Gapminder-style bubble chart with trend line and R², and a bar chart race, animated over time
- Wars, famines and economic crises marked on the charts
- PNG and CSV export, and links that restore the exact view

The name comes from *Theatrum Orbis Terrarum* (1570), Abraham Ortelius's atlas.

## Development

Building needs only Python 3.10+, with no packages to install:

```sh
python scripts/build.py --serve   # http://localhost:8000, rebuilds on change
```

The result is `dist/index.html`, a single page with the code and data inside, plus
`dist/regions.json`, downloaded only when the regions are opened. It loads d3
and the map geometry from a CDN. Every push to `main` is tested and deployed to GitHub Pages.

| Path | Contents |
| --- | --- |
| `src/index.html` | Page markup |
| `src/css/`, `src/js/` | Styles and code by feature, joined in file-name order |
| `data/events.json` | Wars, crises and other events (edit by hand) |
| `data/countries.json` | Map ids, country codes and display names (edit by hand) |
| `data/owid_charts.json` | Our World in Data charts offered in the picker (edit by hand) |
| `data/region_names.json` | Short names and English search terms for regions (edit by hand) |
| `data/regions.json`, `data/region_map.json` | Regional data and boundaries (generated) |
| `data/indicators.json`, `data/owid_catalogue.json` | Data snapshot and chart details (generated) |
| `scripts/` | Build, download and data preparation |

The JS files share one scope, so there are no imports. To add a built-in metric, add its
source in `scripts/fetch_data.py` and `scripts/prepare_data.py`, then an entry in
`src/js/03_metrics.js`.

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
python scripts/prepare_owid.py    # checks every chart, rewrites data/owid_catalogue.json
python scripts/prepare_regions.py # downloads regional data, rewrites data/regions.json
```

`scripts/prepare_region_map.py` is only needed when Eurostat publishes a new NUTS version
(region boundaries change about every three years).

## Data and credits

World Bank World Development Indicators, UN World Population Prospects, UN IGME and UNDP,
partly via Our World in Data; Eurostat for European regions. Region boundaries: © EuroGeographics,
via Eurostat GISCO. Each view names its source. The event list was compiled by
hand and is not exhaustive; a marker means an anomaly happened during an event, not that
the event caused it.

Built with AI assistance (Claude).
