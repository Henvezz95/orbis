"""Tests can run side by side (pytest -n 4): each process then builds the app into a folder of its own."""
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import build  # noqa: E402

if os.environ.get("PYTEST_XDIST_WORKER"):
    _folder = tempfile.TemporaryDirectory(prefix="orbis-dist-")  # deleted when the process ends
    build.DIST = Path(_folder.name)
