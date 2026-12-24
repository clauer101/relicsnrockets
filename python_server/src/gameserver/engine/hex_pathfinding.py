"""Hex pathfinding on the game map.

Provides pathfinding utilities for critter movement on hexagonal grids.
Used to generate and validate paths from map entry points to the base.

Paths are pre-defined in map config as ordered hex coordinate lists.
This module provides:
- Path validation (connectivity, no gaps)
- Pathfinding (BFS from spawn to castle)
- Path distance calculation
- Sub-path extraction (for spawn-on-death placement)
"""

from __future__ import annotations

import math
from collections import deque
from typing import Any, Mapping, Optional

from gameserver.models.hex import HexCoord
from gameserver.models.tile_types import BRIDGE_TILE_AXES, CASTLE_TILE_TYPE, SLOPE_TILE, tile_kind

# sqrt(3) — distance between two adjacent flat-top hex centers in "size=1" space
_SQRT3 = math.sqrt(3)

# The six flat-top hex neighbor offsets. Canonical source — reuse this instead
# of hand-rolling another copy (admin.py and maze_generator.py both used to).
HEX_DIRS: tuple[tuple[int, int], ...] = (
    (1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1),
)


def validate_path(path: list[HexCoord]) -> bool:
    """Check that each consecutive pair in the path are hex neighbors.

    Args:
        path: Ordered list of hex coordinates.

    Returns:
        True if the path is valid (all steps are between neighbors).
    """
    if len(path) < 2:
        return True
    return all(path[i].distance_to(path[i + 1]) == 1 for i in range(len(path) - 1))


def find_path_from_spawn_to_castle(tiles: Mapping[str, Any]) -> Optional[list[HexCoord]]:
    """Find a path from any spawnpoint to the castle using BFS.

    The castle is the empire's era base (any ``BASE_*`` building, see
    ``tile_types.tile_kind``); a plain ``castle`` tile counts too.
    Traverses spawnpoint, path, empty, and castle tiles via 6-connected hex neighbors.
    Explicit path tiles are supported for backwards compatibility but are no longer
    required — the shortest route through empty land is used automatically.

    Args:
        tiles: ``{"q,r": tile}`` where a tile is a type string or a tile dict.

    Returns:
        List of HexCoord from spawn to the nearest castle, or None if no path exists.
    """
    castle_keys: set[tuple[int, int]] = set()
    spawn_keys: list[str] = []

    for key, value in tiles.items():
        kind = tile_kind(value)
        if kind == CASTLE_TILE_TYPE:
            castle_keys.add(_key_to_coords(key))
        elif kind == 'spawnpoint':
            spawn_keys.append(key)

    if not castle_keys or not spawn_keys:
        return None

    def hex_neighbors(q: int, r: int) -> list[tuple[int, int]]:
        return [(q + dq, r + dr) for dq, dr in HEX_DIRS]

    # BFS from each spawnpoint
    for spawn_key in spawn_keys:
        spawn_q, spawn_r = _key_to_coords(spawn_key)

        queue: deque[tuple[int, int]] = deque([(spawn_q, spawn_r)])
        visited: set[tuple[int, int]] = {(spawn_q, spawn_r)}
        parent: dict[tuple[int, int], Optional[tuple[int, int]]] = {(spawn_q, spawn_r): None}

        while queue:
            q, r = queue.popleft()

            # Reached a castle (era base)?
            if (q, r) in castle_keys:
                # Reconstruct path
                path: list[tuple[int, int]] = []
                current: Optional[tuple[int, int]] = (q, r)
                while current is not None:
                    path.append(current)
                    current = parent.get(current)
                path.reverse()
                return [HexCoord(pq, pr) for pq, pr in path]

            # Explore neighbors; a bridge only connects the two ends of its deck
            own_axis = _bridge_axis(tiles, q, r)
            for direction, (nq, nr) in enumerate(hex_neighbors(q, r)):
                if own_axis is not None and direction % 3 != own_axis:
                    continue
                next_axis = _bridge_axis(tiles, nq, nr)
                if next_axis is not None and direction % 3 != next_axis:
                    continue
                if (nq, nr) not in visited:
                    neighbor_key = f"{nq},{nr}"
                    neighbor_kind = tile_kind(tiles[neighbor_key]) if neighbor_key in tiles else ""

                    # Only traverse through passable tiles
                    if neighbor_kind in ('spawnpoint', 'path', 'empty', CASTLE_TILE_TYPE, SLOPE_TILE) or next_axis is not None:
                        visited.add((nq, nr))
                        parent[(nq, nr)] = (q, r)
                        queue.append((nq, nr))

    return None


def _bridge_axis(tiles: Mapping[str, Any], q: int, r: int) -> Optional[int]:
    value = tiles.get(f"{q},{r}")
    return BRIDGE_TILE_AXES.get(tile_kind(value)) if value is not None else None


def _key_to_coords(k: str) -> tuple[int, int]:
    q, r = k.split(',')
    return int(q), int(r)

def path_distance(path: list[HexCoord]) -> int:
    """Return the number of steps in a path (len - 1)."""
    return max(0, len(path) - 1)


def sub_path_from(path: list[HexCoord], start_index: int) -> list[HexCoord]:
    """Extract a sub-path starting from a given index.

    Useful for spawn-on-death: children start partway along the parent's path.

    Args:
        path: The full path.
        start_index: Index to start from (clamped to valid range).

    Returns:
        Sub-path from start_index to the end.
    """
    start_index = max(0, min(start_index, len(path) - 1))
    return path[start_index:]


def critter_hex_pos(path: list[HexCoord], path_progress: float) -> tuple[float, float]:
    """Return the interpolated (q, r) position of a critter on its path.

    path_progress is normalized in [0.0, 1.0] over the whole path.
    Returns sub-tile-precise floating-point hex coordinates — the critter
    is between two hex centers, not snapped to a grid tile.

    Args:
        path: Ordered list of HexCoord tile centers the critter follows.
        path_progress: Normalized progress [0, 1] along the path.

    Returns:
        (q, r) as floats representing the interpolated hex position.
    """
    if not path:
        return (0.0, 0.0)
    if len(path) == 1:
        return (float(path[0].q), float(path[0].r))
    max_idx = len(path) - 1
    float_idx = path_progress * max_idx
    idx = min(int(float_idx), max_idx - 1)
    frac = float_idx - idx
    a, b = path[idx], path[idx + 1]
    return (a.q + (b.q - a.q) * frac, a.r + (b.r - a.r) * frac)


def hex_world_distance(q1: float, r1: float, q2: float, r2: float) -> float:
    """Euclidean distance between two positions in hex-world space.

    Works for any combination of integer tile coords and fractional critter
    positions.  1 unit = distance between two adjacent tile centers
    (flat-top hex layout, independent of canvas hexSize).

    Formula derivation:
      hexToPixel maps (q, r) → (1.5·q, √3/2·q + √3·r) at size=1.
      All six neighbors are exactly √3 pixels away at size=1.
      → hex_units = euclidean_pixel_distance / √3

    Args:
        q1, r1: First position (hex-space, may be fractional).
        q2, r2: Second position (hex-space, may be fractional).

    Returns:
        Distance in hex units (float).
    """
    dq = q2 - q1
    dr = r2 - r1
    dx = 1.5 * dq
    dy = 0.5 * _SQRT3 * dq + _SQRT3 * dr
    return math.sqrt(dx * dx + dy * dy) / _SQRT3
