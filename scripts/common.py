"""Helpers shared by the data scripts."""
import re
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW, DATA = ROOT / "raw", ROOT / "data"
OWID = "https://ourworldindata.org/grapher"
OWID_QUERY = "?v=1&csvType=full&useColumnShortNames=true"
OWID_CODE_FIX = {"OWID_KOS": "XKX", "OWID_WRL": "WLD"}

# The current year is always incomplete (or a projection), so it is never used
YEAR_MIN, YEAR_MAX = 1960, date.today().year - 1


class DownloadError(Exception):
    pass


def clean_citation(text: str) -> str:
    """Drop the "processed by Our World in Data" suffix; the app credits OWID itself."""
    return re.sub(r" – (with \w+ processing|processed) by Our World in Data$", "", text).strip(" .")


def fetch(url: str, is_valid=lambda body: True, attempts: int = 5) -> bytes:
    """Download with retries; 403 and 404 are final."""
    request = urllib.request.Request(url, headers={"User-Agent": "orbis-atlas/1.0 (+https://github.com/Henvezz95/orbis)"})
    problem = ""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read()
            if is_valid(body):
                return body
            problem = "unexpected content"
        except urllib.error.HTTPError as err:
            problem = f"HTTP {err.code}"
            if err.code in (403, 404):
                break
        except OSError as err:
            problem = str(err)
        if attempt < attempts:
            wait = 15 * attempt
            print(f"{url.split('?')[0]}: {problem}; retrying in {wait} s")
            time.sleep(wait)
    raise DownloadError(problem)
