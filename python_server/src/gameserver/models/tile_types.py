"""Hex-map tile type constants shared by engine and network code.

A tile type is either one of the fixed types below or a structure (tower) iid.
Buildings occupy tiles with the fixed type ``building``; the building's iid and
anchor flag live in the tile dict (``{"type": "building", "iid": ..., "anchor": True}``).
"""

from __future__ import annotations

from typing import Any

BUILDING_TILE = "building"

# A bought bridge: its deck joins the neighbors HEX_DIRS[axis] and HEX_DIRS[axis + 3]
BRIDGE_TILE_AXES: dict[str, int] = {f"bridge_{axis}": axis for axis in range(3)}

# A bought slope between two floors of a terraced map: walkable, nothing can stand on it
SLOPE_TILE = "slope"

# Tiles the terrain put there; a map save cannot add, remove or change them
TERRAIN_TILES: frozenset[str] = frozenset({*BRIDGE_TILE_AXES, SLOPE_TILE})

# Tile types that are not towers. Every other tile type is a structure iid.
NON_TOWER_TILE_TYPES: frozenset[str] = frozenset(
    {"empty", "path", "spawnpoint", "castle", "blocked", "void", BUILDING_TILE, "", *TERRAIN_TILES}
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


def paid_tile_count(hex_map: Any) -> int:
    """Tiles that count for the price of the next one (bridges do not raise it)."""
    return sum(1 for value in hex_map.values() if tile_kind(value) not in ("void", *BRIDGE_TILE_AXES))
