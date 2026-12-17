import sys
from pathlib import Path

# Lambda imports modules flat from src/ (CodeUri: src/), so mirror that here.
SRC = Path(__file__).resolve().parents[1] / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))
