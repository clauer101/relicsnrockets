"""Run mypy with the project virtualenv, on Windows as well as Linux (pre-commit hook)."""

import subprocess
import sys
from pathlib import Path

CANDIDATES = (
    "python_server/.venv/Scripts/python.exe",
    ".venv/Scripts/python.exe",
    ".venv/bin/python",
    "python_server/.venv/bin/python",
)


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    for candidate in CANDIDATES:
        python = root / candidate
        if python.is_file():
            return subprocess.call([str(python), "-m", "mypy", *sys.argv[1:]], cwd=root)
    print(f"No project virtualenv found, tried: {', '.join(CANDIDATES)}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
