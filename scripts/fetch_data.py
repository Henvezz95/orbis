"""Download the raw source data into raw/ (not committed).

Run this, then scripts/prepare_data.py, to refresh the embedded snapshot.
Downloads are spaced out because the World Bank API throttles bulk requests.
"""
import json
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

RAW = Path(__file__).resolve().parent.parent / "raw"
YEARS = "1960:2025"
WB_API = "https://api.worldbank.org/v2"
OWID = "https://ourworldindata.org/grapher"

WB_INDICATORS = [
    "SP.DYN.TFRT.IN", "SP.POP.TOTL", "SP.DYN.LE00.IN",
    "NY.GDP.MKTP.CD", "NY.GDP.MKTP.KD", "NY.GDP.MKTP.PP.KD",
    "NY.GDP.PCAP.CD", "NY.GDP.PCAP.KD", "NY.GDP.PCAP.PP.KD",
]
OWID_CHARTS = [
    "children-born-per-woman", "population", "life-expectancy",
    "child-mortality", "human-development-index", "median-age",
]


def is_valid(path: str, body: bytes) -> bool:
    """The World Bank sometimes answers 200 with an error page or message."""
    if path.endswith(".csv"):
        return body.lower().startswith(b"entity,code,year")
    try:
        payload = json.loads(body)
    except ValueError:
        return False
    return isinstance(payload, list) and len(payload) == 2 and bool(payload[1])


def download(url: str, filename: str, attempts: int = 5) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "orbis-atlas/1.0"})
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read()
            if is_valid(filename, body):
                (RAW / filename).write_bytes(body)
                print(f"{filename}: {len(body) / 1e6:.1f} MB")
                return
            problem = "unexpected content"
        except (urllib.error.URLError, OSError) as err:
            problem = str(err)
        if attempt < attempts:
            wait = 15 * attempt
            print(f"{filename}: {problem}; retrying in {wait} s")
            time.sleep(wait)
    raise SystemExit(f"Could not download {filename}: {problem}")


def main() -> None:
    RAW.mkdir(exist_ok=True)
    jobs = [
        (f"{WB_API}/country?format=json&per_page=400", "wb_countries.json"),
        (f"{WB_API}/sources/2/indicators?format=json&per_page=3000", "wb_catalogue.json"),
    ]
    jobs += [(f"{WB_API}/country/all/indicator/{code}?format=json&per_page=20000&date={YEARS}",
              f"wb_{code}.json") for code in WB_INDICATORS]
    jobs += [(f"{OWID}/{chart}.csv?v=1&csvType=full&useColumnShortNames=true",
              f"owid_{chart}.csv") for chart in OWID_CHARTS]
    for url, filename in jobs:
        download(url, filename)
        time.sleep(3)
    (RAW / "fetched_on.txt").write_text(date.today().isoformat())


if __name__ == "__main__":
    main()
