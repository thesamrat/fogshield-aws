import sys
from pathlib import Path

# Lambda imports modules flat from src/ (CodeUri: src/), so mirror that here.
SRC = Path(__file__).resolve().parents[1] / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import urllib.request

import pytest


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    """Tests must be hermetic: fail loudly if anything tries to reach the internet."""
    def blocked(*args, **kwargs):
        raise AssertionError(f"network access attempted in tests: {args[:1]}")
    monkeypatch.setattr(urllib.request, "urlopen", blocked)
