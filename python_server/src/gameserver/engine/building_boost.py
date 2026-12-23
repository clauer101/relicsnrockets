"""Building boost: a building strengthens what stands on selected neighbor tiles.

Two separate effects (in ``effects``) give the strength as a fraction:
``building_boost_effect`` for buildings, ``tower_boost_effect`` for towers.
``building_boost_neighbor`` (item attribute) names the boosted tiles around the
building by number: ``a1``, ``a2``, ... on the first ring, ``b1``, ... on the
second. Numbering starts straight north of the top tile of the building's
leftmost column and runs clockwise (see ``docs/boost_tiles.png``).
Only completed, placed buildings boost.

A building boost raises every effect of a building except unlocks and the map
vision radius (see ``is_boostable``), a
tower boost the damage, fire rate, burn DPS and slow strength of towers. Several
boosters add up.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Collection, Iterable, Mapping, Optional

from gameserver.models.footprints import resolve_footprint
from gameserver.models.tile_types import BUILDING_TILE
from gameserver.util import effects as fx

if TYPE_CHECKING:
    from gameserver.engine.upgrade_provider import UpgradeProvider

Cell = tuple[int, int]

# Ring letter of a tile name -> distance from the building.
RINGS: dict[str, int] = {"a": 1, "b": 2}
_TILE_NAME = re.compile(r"([ab])([1-9][0-9]*)")

BOOST_EFFECT_KEYS = frozenset({fx.BUILDING_BOOST_EFFECT, fx.TOWER_BOOST_EFFECT})
# On/off switches (value 1): a factor would change nothing but the display.
_UNLOCK_PREFIXES = ("enable_", "spy_")
# Not boosted besides the switches: the vision radius is cut to whole tiles, and
# boosted boosts would feed each other.
_UNBOOSTED_KEYS = BOOST_EFFECT_KEYS | {"ruler_unlock", fx.MAP_VISION_RADIUS_OFFSET}


def is_boostable(key: str) -> bool:
    """Whether a building boost raises this effect."""
    return key not in _UNBOOSTED_KEYS and not key.startswith(_UNLOCK_PREFIXES)


@dataclass(frozen=True)
class Booster:
    """A placed building with a boost, and the tiles it reaches."""

    iid: str
    cells: frozenset[Cell]
    active: bool  # completed
    building_value: float = 0.0  # boost of buildings on these tiles
    tower_value: float = 0.0  # boost of towers on these tiles


def _building_tiles(hex_map: Mapping[str, Any]) -> dict[str, set[Cell]]:
    """Occupied cells of every placed building."""
    tiles: dict[str, set[Cell]] = {}
    for key, value in hex_map.items():
        if isinstance(value, dict) and value.get("type") == BUILDING_TILE and value.get("iid"):
            q, r = (int(v) for v in key.split(","))
            tiles.setdefault(value["iid"], set()).add((q, r))
    return tiles


def _hex_distance(a: Cell, b: Cell) -> int:
    dq, dr = a[0] - b[0], a[1] - b[1]
    return max(abs(dq), abs(dr), abs(dq + dr))


def _screen(q: float, r: float) -> tuple[float, float]:
    """Flat-top hex position, y growing downwards (south)."""
    return 1.5 * q, math.sqrt(3) * (q / 2 + r)


def ring_tiles(own: Collection[Cell], distance: int) -> list[Cell]:
    """Tiles at ``distance`` from a building, in numbering order.

    The first one lies straight north of the top tile of the leftmost column,
    the others follow clockwise. All footprints are convex, so sorting by the
    angle around the building's center walks the ring tile by tile.
    """
    steps = range(-distance, distance + 1)
    candidates = {(q + dq, r + dr) for q, r in own for dq in steps for dr in steps}
    ring = [c for c in candidates if min(_hex_distance(c, o) for o in own) == distance]
    cx, cy = _screen(sum(q for q, _ in own) / len(own), sum(r for _, r in own) / len(own))

    def angle(cell: Cell) -> float:
        x, y = _screen(*cell)
        return math.atan2(x - cx, cy - y) % math.tau  # 0 = north, clockwise

    ring.sort(key=angle)
    q, r = min(own)
    start = ring.index((q, r - distance))
    return ring[start:] + ring[:start]


def parse_tile_name(name: str) -> Optional[tuple[int, int]]:
    """``(ring distance, number)`` of a tile name like ``a3``, None if malformed."""
    match = _TILE_NAME.fullmatch(name)
    return (RINGS[match[1]], int(match[2])) if match else None


def boosted_tiles(own: Collection[Cell], names: Iterable[str]) -> set[Cell]:
    """Cells the tile names stand for around a building (unknown names are ignored)."""
    rings: dict[int, list[Cell]] = {}
    cells = set()
    for name in names:
        parsed = parse_tile_name(name)
        if parsed is None:
            continue
        distance, number = parsed
        if distance not in rings:
            rings[distance] = ring_tiles(own, distance)
        if number <= len(rings[distance]):
            cells.add(rings[distance][number - 1])
    return cells


def _neighbor_names(upgrades: UpgradeProvider, iid: str) -> tuple[str, ...]:
    """The item's own tile list, else that of the nearest building it replaced.

    Numbers mean other tiles on another shape, so only a predecessor with the
    same footprint passes its list on.
    """
    footprint = upgrades.items[iid].footprint
    for source, _effects in upgrades.effect_sources(iid):
        item = upgrades.items[source]
        if item.building_boost_neighbor and item.footprint == footprint:
            return tuple(item.building_boost_neighbor)
    return ()


def boost_tile_count(upgrades: UpgradeProvider, iid: str) -> int:
    """How many tiles around the building ``iid`` it boosts (0 when none)."""
    return len(_neighbor_names(upgrades, iid))


def boost_cells(upgrades: UpgradeProvider, iid: str) -> list[list[int]]:
    """The tiles ``iid`` boosts, relative to its footprint cells (as sent in ``footprint``).

    For drawing the boost area of a not yet placed building.
    """
    names = _neighbor_names(upgrades, iid)
    if not names:
        return []
    own = resolve_footprint(upgrades.items[iid].footprint)
    return [list(c) for c in sorted(boosted_tiles(own, names))]


def find_boosters(
    hex_map: Mapping[str, Any], buildings: Mapping[str, float], upgrades: UpgradeProvider,
) -> list[Booster]:
    """All placed boosting buildings, finished or not."""
    boosters = []
    for iid, own in _building_tiles(hex_map).items():
        if iid not in buildings:
            continue
        effects = upgrades.get_effects(iid)
        building_value = effects.get(fx.BUILDING_BOOST_EFFECT, 0.0)
        tower_value = effects.get(fx.TOWER_BOOST_EFFECT, 0.0)
        if building_value <= 0 and tower_value <= 0:
            continue
        cells = boosted_tiles(own, _neighbor_names(upgrades, iid))
        if not cells:
            continue
        boosters.append(Booster(iid, frozenset(cells), buildings[iid] <= 0, building_value, tower_value))
    return boosters


def boost_by_cell(boosters: list[Booster]) -> dict[Cell, float]:
    """Summed active tower boost per tile (what a tower standing there gets)."""
    cells: dict[Cell, float] = {}
    for booster in boosters:
        if booster.active and booster.tower_value > 0:
            for cell in booster.cells:
                cells[cell] = cells.get(cell, 0.0) + booster.tower_value
    return cells


def building_boosters(
    hex_map: Mapping[str, Any], boosters: list[Booster],
) -> dict[str, list[Booster]]:
    """Active building boosters reaching each placed building (once, however many tiles match)."""
    result: dict[str, list[Booster]] = {}
    for iid, own in _building_tiles(hex_map).items():
        hits = [b for b in boosters if b.active and b.building_value > 0 and b.iid != iid and b.cells & own]
        if hits:
            result[iid] = hits
    return result


def boost_building_effects(effects: Mapping[str, float], boost: float) -> dict[str, float]:
    """Building effects raised by ``boost``. Negative values (e.g. travel time) grow too."""
    return {k: v * (1.0 + boost) if is_boostable(k) else v for k, v in effects.items()}


def boost_shot_effects(effects: Mapping[str, float], boost: float) -> dict[str, float]:
    """Tower shot effects with burn DPS and slow strength raised by ``boost``."""
    out = dict(effects)
    if boost and "burn_dps" in out:
        out["burn_dps"] *= 1.0 + boost
    if boost and "slow_ratio" in out:
        # slow_ratio is the remaining speed: boost the part that is taken away.
        out["slow_ratio"] = max(0.0, 1.0 - (1.0 - out["slow_ratio"]) * (1.0 + boost))
    return out


def boost_tower_stats(stats: Mapping[str, Any], boost: float) -> dict[str, Any]:
    """``effective_structure_stats`` of a tower standing on a boosted tile."""
    return {
        **stats,
        "damage": stats["damage"] * (1.0 + boost),
        "reload_time_ms": stats["reload_time_ms"] / (1.0 + boost),
        "effects": boost_shot_effects(stats["effects"], boost),
    }
