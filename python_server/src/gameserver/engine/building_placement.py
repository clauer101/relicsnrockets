"""Building placement on the hex map (pure functions, no I/O).

A placed building occupies every tile of its footprint. Each of those tiles is
stored in ``Empire.hex_map`` as ``{"type": "building", "iid": <iid>}``; the
anchor tile additionally carries ``"anchor": True``. Because the tile type is
not ``empty``, buildings block critters exactly like towers do.

All checks run on a map from which the building itself has been removed, so
the same code validates a first placement and a move.

Chains (``builds_on``): a building replaces its predecessor. A footprint tile may
be empty or belong to a completed, placed predecessor, and the footprint must
cover at least one tile of one. Without such a predecessor on the map there is no
valid spot at all. Every predecessor it covers disappears from the map as a whole
(it is built over). A building that is already placed ignores the chain when it
moves: the predecessor is already gone.

Swaps: a building or tower that is moved onto another one whose tiles are exactly
the target footprint changes places with it. The era base (the castle) also swaps
with several smaller ones, as long as each lies completely inside the target
footprint. A spawnpoint swaps with a one-tile building or tower. Spawnpoint and
castle swap with each other; a castle larger than one tile has to be the one moved.

Sites: some buildings only stand on certain ground (a harbor needs water next to
it and no slope under it). ``site_rule`` answers that for a building and its cells; it is asked for every
building that is placed, moved or displaced by a swap.
"""

from __future__ import annotations

from typing import Any, Callable, Collection, Iterable, Optional

from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
from gameserver.models.footprints import resolve_footprint
from gameserver.models.tile_types import BUILDING_TILE, NON_TOWER_TILE_TYPES, is_era_base_tile

HexMap = dict[str, Any]
Cell = tuple[int, int]
# (iid, cells) -> reason code why that building may not stand there, or None
SiteRule = Callable[[str, Collection[Cell]], Optional[str]]

# Reason codes returned to clients (the frontend maps them to texts).
REASON_OUTSIDE = "outside_territory"
REASON_OCCUPIED = "occupied"
REASON_BATTLE_PATH = "battle_path"
REASON_PATH_BLOCKED = "path_blocked"
REASON_PREDECESSOR = "predecessor_required"
REASON_WATER = "water_required"
REASON_SLOPE = "level_ground_required"


def _key(q: int, r: int) -> str:
    return f"{q},{r}"


def _type(value: Any) -> str:
    if isinstance(value, dict):
        return str(value.get("type", "empty"))
    return str(value) if value else "empty"


def _neighbors(q: int, r: int) -> list[Cell]:
    return [(q + dq, r + dr) for dq, dr in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1))]


def footprint_cells(footprint: str, q: int, r: int) -> list[Cell]:
    """Absolute cells of a footprint whose anchor sits on ``(q, r)``."""
    return [(q + dq, r + dr) for dq, dr in resolve_footprint(footprint)]


def building_cells(hex_map: HexMap, iid: str) -> list[Cell]:
    """Cells currently occupied by building ``iid`` (empty if not placed)."""
    cells: list[Cell] = []
    for key, value in hex_map.items():
        if isinstance(value, dict) and value.get("type") == BUILDING_TILE and value.get("iid") == iid:
            q, r = (int(v) for v in key.split(","))
            cells.append((q, r))
    return cells


def building_anchor(hex_map: HexMap, iid: str) -> Optional[Cell]:
    """Anchor cell of building ``iid``, or None if it is not placed."""
    for key, value in hex_map.items():
        if (
            isinstance(value, dict)
            and value.get("type") == BUILDING_TILE
            and value.get("iid") == iid
            and value.get("anchor")
        ):
            q, r = (int(v) for v in key.split(","))
            return (q, r)
    return None


def placed_predecessors(hex_map: HexMap, builds_on: Iterable[str], buildings: dict[str, float]) -> set[str]:
    """Predecessors a new building must be built over: completed and placed on the map.

    A predecessor that is unfinished or not on the map (empires that predate
    placement) does not constrain the new building.
    """
    return {
        iid for iid in builds_on
        if iid in buildings and buildings[iid] <= 0 and building_anchor(hex_map, iid) is not None
    }


def built_over(buildings: dict[str, float], items: dict[str, Any]) -> set[str]:
    """Buildings that a started successor has replaced for good (``builds_on``).

    A built-over building stays in the list of finished buildings (its effects and
    requirements count), but it is gone from the map and can never be placed again.
    """
    return {
        pred
        for iid in buildings
        if (item := items.get(iid)) is not None
        for pred in item.builds_on
        if pred in buildings
    }


def current_wall(buildings: dict[str, float], items: dict[str, Any]) -> tuple[str, bool] | None:
    """The wall level standing on an empire's outline as ``(iid, under_construction)``.

    The one under construction wins (it replaces its predecessor), otherwise the
    highest completed one. ``None`` without a wall.
    """
    walls = {
        iid: remaining for iid, remaining in buildings.items()
        if (item := items.get(iid)) is not None and item.placement == "border"
    }
    for under_construction in (True, False):
        iids = [iid for iid, remaining in walls.items() if (remaining > 0) == under_construction]
        replaced = {pred for iid in iids for pred in items[iid].builds_on}
        for iid in iids:
            if iid not in replaced:
                return iid, under_construction
    return None


def remove_building(hex_map: HexMap, iid: str) -> None:
    """Turn every tile of building ``iid`` back into an empty tile."""
    for q, r in building_cells(hex_map, iid):
        hex_map[_key(q, r)] = "empty"


def place_building(
    hex_map: HexMap, iid: str, cells: Iterable[Cell], anchor: Cell, predecessors: Iterable[str] = (),
) -> None:
    """Write the building tiles. The caller has validated the placement.

    Predecessors whose tiles are covered are removed from the map first (built
    over). They stay in the empire's buildings.
    """
    cells = list(cells)
    for iid_below in _covered_predecessors(hex_map, cells, set(predecessors)):
        remove_building(hex_map, iid_below)
    for q, r in cells:
        tile: dict[str, Any] = {"type": BUILDING_TILE, "iid": iid}
        if (q, r) == anchor:
            tile["anchor"] = True
        hex_map[_key(q, r)] = tile


def _covered_predecessors(hex_map: HexMap, cells: Iterable[Cell], predecessors: set[str]) -> set[str]:
    """Predecessors that have at least one tile under ``cells``."""
    covered: set[str] = set()
    for q, r in cells:
        tile = hex_map.get(_key(q, r))
        if isinstance(tile, dict) and tile.get("type") == BUILDING_TILE and tile.get("iid") in predecessors:
            covered.add(tile["iid"])
    return covered


def _path_cells(hex_map: HexMap) -> Optional[set[Cell]]:
    path = find_path_from_spawn_to_castle(hex_map)
    if path is None:
        return None
    return {(c.q, c.r) for c in path}


class PlacementChecker:
    """Validates anchors for one building against a fixed map snapshot.

    ``hex_map`` must not contain the building itself (strip it first when
    moving). The current path is computed once; a candidate only needs a new
    path search when it touches that path.
    """

    def __init__(
        self, hex_map: HexMap, footprint: str, battle_path: Optional[set[Cell]] = None,
        predecessors: Optional[set[str]] = None, iid: str = "", site_rule: Optional[SiteRule] = None,
    ):
        self._map = hex_map
        self._iid = iid
        self._site_rule = site_rule
        self._footprint = footprint
        # None: no chain, nothing is required. A set (possibly empty): the footprint must cover one of them.
        self._predecessors = predecessors
        self._battle_path = battle_path or set()
        self._path = _path_cells(hex_map)

    def _owned(self, q: int, r: int) -> bool:
        return _type(self._map.get(_key(q, r), "void")) != "void"

    def reason(self, q: int, r: int, bought: Collection[Cell] = ()) -> Optional[str]:
        """Why the anchor ``(q, r)`` is invalid, or None if it is valid.

        ``bought``: footprint tiles that are bought together with the placement
        and count as own empty tiles.
        """
        cells = footprint_cells(self._footprint, q, r)
        if any(c not in bought and not self._owned(*c) for c in cells):
            return REASON_OUTSIDE
        covered = _covered_predecessors(self._map, cells, self._predecessors or set())
        for cq, cr in cells:
            if (cq, cr) in bought:
                continue
            tile = self._map[_key(cq, cr)]
            below = tile.get("iid") if isinstance(tile, dict) else None
            if _type(tile) != "empty" and below not in covered:
                return REASON_OCCUPIED
        if self._predecessors is not None and not covered:
            return REASON_PREDECESSOR
        site_reason = self._site_rule(self._iid, cells) if self._site_rule is not None else None
        if site_reason:
            return site_reason
        if self._battle_path and any(c in self._battle_path for c in cells):
            return REASON_BATTLE_PATH
        if self._path is None or any(c in self._path for c in cells):
            trial = dict(self._map)
            for iid_below in covered:
                remove_building(trial, iid_below)
            for cq, cr in cells:
                trial[_key(cq, cr)] = {"type": BUILDING_TILE, "iid": self._iid} if self._iid else BUILDING_TILE
            if _path_cells(trial) is None:
                return REASON_PATH_BLOCKED
        return None

    def candidates(self) -> list[Cell]:
        """Every anchor whose footprint touches at least one own tile."""
        offsets = resolve_footprint(self._footprint)
        found: set[Cell] = set()
        for key, value in self._map.items():
            if _type(value) == "void":
                continue
            q, r = (int(v) for v in key.split(","))
            for dq, dr in offsets:
                found.add((q - dq, r - dr))
        return sorted(found)

    def tiles_to_buy(self, q: int, r: int, is_buyable: Callable[[int, int], bool]) -> list[Cell]:
        """Tiles to buy so that the anchor ``(q, r)`` becomes valid, in buying order.

        Each tile borders the territory or a tile before it. Empty if nothing has
        to be bought or if buying does not make the anchor valid.
        """
        missing = [c for c in footprint_cells(self._footprint, q, r) if not self._owned(*c)]
        if not missing or not all(is_buyable(*c) for c in missing):
            return []
        order: list[Cell] = []
        while missing:
            following = next(
                (c for c in missing if any(n in order or self._owned(*n) for n in _neighbors(*c))), None)
            if following is None:
                return []
            missing.remove(following)
            order.append(following)
        return order if self.reason(q, r, order) is None else []

    def purchases(self, is_buyable: Callable[[int, int], bool]) -> dict[Cell, list[Cell]]:
        """Every anchor that becomes valid by buying tiles, with :meth:`tiles_to_buy`."""
        border = {
            n for key, value in self._map.items() if _type(value) != "void"
            for n in _neighbors(*(int(v) for v in key.split(",")))
            if not self._owned(*n)
        }
        anchors = {(q - dq, r - dr) for q, r in border for dq, dr in resolve_footprint(self._footprint)}
        found = {a: self.tiles_to_buy(*a, is_buyable) for a in sorted(anchors)}
        return {a: tiles for a, tiles in found.items() if tiles}


def swap_target(
    hex_map: HexMap, footprint: str, source: Cell, q: int, r: int, battle_path: Optional[set[Cell]] = None,
    site_rule: Optional[SiteRule] = None,
) -> Optional[str]:
    """What changes places when what is anchored on ``source`` moves to ``(q, r)``.

    The iid of the other building or tower; for the era base possibly several,
    comma-separated. None if that is no swap: the target tiles must be exactly one
    other building or tower (era base: every one of them lies completely on the
    target tiles), the routes must stay open, no tile of either side may be on the
    active critter path and every building must be allowed on its new tiles.
    """
    own = footprint_cells(footprint, *source)
    cells = footprint_cells(footprint, q, r)
    if set(own) & set(cells):
        return None
    is_base = is_era_base_tile(hex_map.get(_key(*source)))
    others: list[str] = []
    for cell in cells:
        tile = hex_map.get(_key(*cell))
        kind = _type(tile)
        if kind == BUILDING_TILE and isinstance(tile, dict):
            other = str(tile.get("iid", ""))
            other_cells = set(building_cells(hex_map, other))
            fits = other_cells <= set(cells) if is_base else other_cells == set(cells)
        elif kind == "spawnpoint" and is_base:
            other, fits = kind, True
        elif kind not in NON_TOWER_TILE_TYPES:
            other = kind
            fits = is_base or len(cells) == 1
        elif kind == "empty" and is_base:
            continue
        else:
            return None
        if not fits:
            return None
        if other not in others:
            others.append(other)
    if not others:
        return None
    if battle_path and any(c in battle_path for c in own + cells):
        return None
    trial = dict(hex_map)
    swap_tiles(trial, footprint, source, (q, r))
    if not _sites_ok(trial, own + cells, site_rule):
        return None
    return ",".join(others) if _path_cells(trial) is not None else None


def _sites_ok(hex_map: HexMap, cells: Iterable[Cell], site_rule: Optional[SiteRule]) -> bool:
    """Whether every building on one of ``cells`` may stand where it stands on ``hex_map``."""
    if site_rule is None:
        return True
    tiles = [hex_map.get(_key(*c)) for c in cells]
    iids = {str(t["iid"]) for t in tiles if isinstance(t, dict) and t.get("type") == BUILDING_TILE and t.get("iid")}
    return not any(site_rule(iid, building_cells(hex_map, iid)) for iid in iids)


def swap_tiles(hex_map: HexMap, footprint: str, source: Cell, target: Cell) -> None:
    """Exchange the tiles of two footprints of the same shape (validated by :func:`swap_target`)."""
    for a, b in zip(footprint_cells(footprint, *source), footprint_cells(footprint, *target)):
        hex_map[_key(*a)], hex_map[_key(*b)] = hex_map[_key(*b)], hex_map[_key(*a)]


def add_swaps(
    spots: dict[str, Any], hex_map: HexMap, footprint: str, source: Cell, battle_path: Optional[set[Cell]] = None,
    site_rule: Optional[SiteRule] = None,
) -> dict[str, Any]:
    """Turn occupied anchors of a move into valid ones where a swap is possible.

    Adds ``swaps``: anchor ``"q,r"`` to the iid that changes places.
    """
    swaps: dict[str, str] = {}
    for key, why in list(spots["reasons"].items()):
        if why != REASON_OCCUPIED:
            continue
        q, r = (int(v) for v in key.split(","))
        other = swap_target(hex_map, footprint, source, q, r, battle_path, site_rule)
        if other:
            swaps[key] = other
            del spots["reasons"][key]
            spots["anchors"].append([q, r])
    spots["swaps"] = swaps
    return spots


def map_without_building(hex_map: HexMap, iid: str) -> HexMap:
    """Copy of ``hex_map`` with building ``iid`` turned back into empty tiles."""
    stripped = dict(hex_map)
    remove_building(stripped, iid)
    return stripped


def check_placement(
    hex_map: HexMap, iid: str, footprint: str, q: int, r: int,
    battle_path: Optional[set[Cell]] = None, predecessors: Optional[set[str]] = None,
    site_rule: Optional[SiteRule] = None,
) -> Optional[str]:
    """Reason code why ``iid`` cannot be anchored at ``(q, r)``, or None if valid.

    ``predecessors``: None for a building without a chain or one that is already
    placed (move); otherwise :func:`placed_predecessors` — an empty set means
    there is nothing to build on, so no spot is valid.
    """
    checker = PlacementChecker(map_without_building(hex_map, iid), footprint, battle_path, predecessors, iid, site_rule)
    return checker.reason(q, r)


def map_without_tower(hex_map: HexMap, q: int, r: int) -> HexMap:
    """Copy of ``hex_map`` with the tower on ``(q, r)`` turned into an empty tile."""
    stripped = dict(hex_map)
    stripped[_key(q, r)] = "empty"
    return stripped


def placement_spots(
    hex_map: HexMap, iid: str, footprint: str, battle_path: Optional[set[Cell]] = None,
    predecessors: Optional[set[str]] = None, site_rule: Optional[SiteRule] = None,
) -> dict[str, Any]:
    """All valid anchors plus a reason per invalid candidate anchor.

    Anchors that are not listed in either collection touch no own tile at all
    (outside the territory).
    """
    checker = PlacementChecker(map_without_building(hex_map, iid), footprint, battle_path, predecessors, iid, site_rule)
    return _spots_of(checker)


def tower_spots(hex_map: HexMap, q: int, r: int, battle_path: Optional[set[Cell]] = None) -> dict[str, Any]:
    """Like :func:`placement_spots` for a one-tile tower standing on ``(q, r)``.

    The tower itself is taken off the map first, so its own tile counts as free.
    """
    checker = PlacementChecker(map_without_tower(hex_map, q, r), "single", battle_path)
    return _spots_of(checker)


def new_tower_spots(hex_map: HexMap, battle_path: Optional[set[Cell]] = None) -> dict[str, Any]:
    """Valid tiles for a tower that is not placed yet (the map is used as it is)."""
    return _spots_of(PlacementChecker(hex_map, "single", battle_path))


def _spots_of(checker: PlacementChecker) -> dict[str, Any]:
    anchors: list[list[int]] = []
    reasons: dict[str, str] = {}
    for q, r in checker.candidates():
        why = checker.reason(q, r)
        if why is None:
            anchors.append([q, r])
        else:
            reasons[_key(q, r)] = why
    return {"anchors": anchors, "reasons": reasons}


def marker_reason(
    hex_map: HexMap, source: Cell, q: int, r: int, site_rule: Optional[SiteRule] = None,
) -> Optional[str]:
    """Why the spawnpoint or castle tile on ``source`` cannot move to ``(q, r)``, or None.

    The target is an empty tile or a one-tile building or tower that swaps places;
    either way the route from spawnpoint to castle must stay open.
    """
    tile = hex_map.get(_key(q, r))
    kind = _type(tile)
    if tile is None or kind == "void":
        return REASON_OUTSIDE
    if (q, r) == source:
        return None
    if kind == BUILDING_TILE and isinstance(tile, dict):
        if len(building_cells(hex_map, str(tile.get("iid", "")))) != 1:
            return REASON_OCCUPIED
    elif kind not in ("empty", "spawnpoint", "castle") and kind in NON_TOWER_TILE_TYPES:
        return REASON_OCCUPIED
    trial = dict(hex_map)
    swap_tiles(trial, "single", source, (q, r))
    if not _sites_ok(trial, [source], site_rule):
        return REASON_OCCUPIED
    return REASON_PATH_BLOCKED if _path_cells(trial) is None else None


def marker_spots(hex_map: HexMap, q: int, r: int, site_rule: Optional[SiteRule] = None) -> dict[str, Any]:
    """Like :func:`tower_spots` for the spawnpoint or castle tile on ``(q, r)``."""
    anchors: list[list[int]] = []
    reasons: dict[str, str] = {}
    swaps: dict[str, str] = {}
    for key, value in hex_map.items():
        if _type(value) == "void":
            continue
        cq, cr = (int(v) for v in key.split(","))
        why = marker_reason(hex_map, (q, r), cq, cr, site_rule)
        if why is not None:
            reasons[key] = why
            continue
        anchors.append([cq, cr])
        kind = _type(value)
        if (cq, cr) != (q, r) and kind != "empty":
            swaps[key] = str(value["iid"]) if kind == BUILDING_TILE else kind
    return {"anchors": anchors, "reasons": reasons, "swaps": swaps}


def reconcile_building_tiles(old_map: HexMap, new_tiles: HexMap) -> Optional[str]:
    """Keep building tiles intact across a whole-map save (``PUT /api/map``).

    Clients only know that a tile is a building; the server owns which one.
    Every stored building tile must come back as a building tile and no new one
    may appear. On success the stored tile data replaces the client's.
    Returns an error message, or None.
    """
    stored = {k: v for k, v in old_map.items() if _type(v) == BUILDING_TILE}
    sent = {k for k, v in new_tiles.items() if _type(v) == BUILDING_TILE}
    if sent != set(stored):
        return "Building tiles cannot be changed through the map editor"
    for key, value in stored.items():
        new_tiles[key] = value
    return None
