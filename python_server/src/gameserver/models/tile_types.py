"""Hex-map tile type constants shared by engine and network code.

A tile type is either one of the fixed types below or a structure (tower) iid.
Buildings occupy tiles with the fixed type ``building``; the building's iid and
anchor flag live in the tile dict (``{"type": "building", "iid": ..., "anchor": True}``).
"""

from __future__ import annotations

from typing import Any

BUILDING_TILE = "building"

# Tile types that are not towers. Every other tile type is a structure iid.
NON_TOWER_TILE_TYPES: frozenset[str] = frozenset(
    {"empty", "path", "spawnpoint", "castle", "blocked", "void", BUILDING_TILE, ""}
)

# The era bases (BASE_<ERA>, see config/buildings.yaml). A base takes the castle's
# place: every route runs from a spawnpoint to one of them.
ERA_BASE_IIDS: frozenset[str] = frozenset(
    f"BASE_{era}" for era in (
        "STONE", "NEOLITHIC", "BRONZE", "IRON", "MEDIEVAL",
        "RENAISSANCE", "INDUSTRIAL", "MODERN", "FUTURE",
    )
)

CASTLE_TILE_TYPE = "castle"


def is_era_base_tile(value: Any) -> bool:
    """True if a hex-map tile value is (part of) an era base building."""
    return isinstance(value, dict) and value.get("type") == BUILDING_TILE and value.get("iid") in ERA_BASE_IIDS


def tile_kind(value: Any) -> str:
    """Plain tile type for routing and castle logic: an era base counts as the castle."""
    if is_era_base_tile(value):
        return CASTLE_TILE_TYPE
    if isinstance(value, dict):
        return str(value.get("type", "empty"))
    return str(value) if value else "empty"
