"""Shot catalog loader — parses config/shots.yaml.

Each entry is one projectile kind (flight, beam or wave) with its optional
explosion. Towers refer to an entry by key (`shot:` in structures.yaml).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

MOTIONS = ("flight", "beam", "wave", "spray")
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def load_shots(path: str | Path = "config/shots.yaml") -> dict[str, dict[str, Any]]:
    """Load the shot catalog.

    Args:
        path: Path to shots.yaml.

    Returns:
        Shot key → entry dict as written in the file (sent to the client as is).

    Raises:
        ValueError: an entry has an unknown motion, no parts, or a bad explosion.
    """
    path = Path(path)
    with path.open(encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    for key, entry in data.items():
        _validate(key, entry)
    return data


def _validate(key: str, entry: Any) -> None:
    if not isinstance(entry, dict):
        raise ValueError(f"shot '{key}': entry must be a mapping")
    if entry.get("motion") not in MOTIONS:
        raise ValueError(f"shot '{key}': motion must be one of {MOTIONS}")
    parts = entry.get("parts")
    if not isinstance(parts, list) or not parts:
        raise ValueError(f"shot '{key}': parts must be a non-empty list")
    explosion = entry.get("explosion")
    if explosion is None:
        return
    if not isinstance(explosion, dict):
        raise ValueError(f"shot '{key}': explosion must be a mapping")
    if not explosion.get("duration_ms", 0) > 0:
        raise ValueError(f"shot '{key}': explosion.duration_ms must be > 0")
    if not _COLOR.match(str(explosion.get("color", ""))):
        raise ValueError(f"shot '{key}': explosion.color must be #rrggbb")
