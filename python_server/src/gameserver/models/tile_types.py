"""Hex-map tile type constants shared by engine and network code.

A tile type is either one of the fixed types below or a structure (tower) iid.
Buildings occupy tiles with the fixed type ``building``; the building's iid and
anchor flag live in the tile dict (``{"type": "building", "iid": ..., "anchor": True}``).
"""

from __future__ import annotations

BUILDING_TILE = "building"

# Tile types that are not towers. Every other tile type is a structure iid.
NON_TOWER_TILE_TYPES: frozenset[str] = frozenset(
    {"empty", "path", "spawnpoint", "castle", "blocked", "void", BUILDING_TILE, ""}
)
