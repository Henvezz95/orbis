"""Download the raw source data into raw/ (not committed).

Run this, then scripts/prepare_data.py and scripts/prepare_owid.py, to refresh the
embedded data. Downloads are spaced out because the World Bank throttles bulk requests.
"""
import json
import time
from datetime import date

from common import OWID, OWID_QUERY, RAW, YEAR_MAX, YEAR_MIN, DownloadError, fetch
from un_projections import UN_FILE, UN_URL, WB_CODES

WB_API = "https://api.worldbank.org/v2"
WB_INDICATORS = [
    "SP.DYN.TFRT.IN", "SP.POP.TOTL", "SP.DYN.LE00.IN",
    "NY.GDP.MKTP.CD", "NY.GDP.MKTP.KD", "NY.GDP.MKTP.PP.KD",
    "NY.GDP.PCAP.CD", "NY.GDP.PCAP.KD", "NY.GDP.PCAP.PP.KD",
]
WB_INDICATORS += [code for code in WB_CODES if code not in WB_INDICATORS]  # to find the UN's projections
WB_INDICATORS.append("SH.DYN.MORT")  # child mortality of groups of countries
OWID_CHARTS = [
    "children-born-per-woman", "population", "life-expectancy",
    "child-mortality", "human-development-index", "median-age",
]


def is_wb_payload(body: bytes) -> bool:
    """The World Bank sometimes answers 200 with an error page or message."""
    try:
        payload = json.loads(body)
    except ValueError:
        return False
    return isinstance(payload, list) and len(payload) == 2 and bool(payload[1])


def is_owid_csv(body: bytes) -> bool:
    return body.lower().startswith(b"entity,code,year")


def is_owid_metadata(body: bytes) -> bool:
    return b'"columns"' in body


def is_gzip(body: bytes) -> bool:
    return body.startswith(b"\x1f\x8b")


def main() -> None:
    RAW.mkdir(exist_ok=True)
    jobs = [
        (f"{WB_API}/country?format=json&per_page=400", "wb_countries.json", is_wb_payload),
        (f"{WB_API}/sources/2/indicators?format=json&per_page=3000", "wb_catalogue.json", is_wb_payload),
    ]
    jobs += [(f"{WB_API}/country/all/indicator/{code}?format=json&per_page=20000&date={YEAR_MIN}:{YEAR_MAX}",
              f"wb_{code}.json", is_wb_payload) for code in WB_INDICATORS]
    for chart in OWID_CHARTS:
        jobs.append((f"{OWID}/{chart}.csv{OWID_QUERY}", f"owid_{chart}.csv", is_owid_csv))
        jobs.append((f"{OWID}/{chart}.metadata.json{OWID_QUERY}", f"owid_{chart}.json", is_owid_metadata))
    jobs.append((f"{OWID}/continents-according-to-our-world-in-data.csv{OWID_QUERY}", "owid_continents.csv", is_owid_csv))
    jobs.append((UN_URL, UN_FILE, is_gzip))
    for url, filename, is_valid in jobs:
        try:
            body = fetch(url, is_valid)
        except DownloadError as err:
            raise SystemExit(f"Could not download {filename}: {err}")
        (RAW / filename).write_bytes(body)
        print(f"{filename}: {len(body) / 1e6:.1f} MB")
        time.sleep(3)
    (RAW / "fetched_on.txt").write_text(date.today().isoformat())


if __name__ == "__main__":
    main()
