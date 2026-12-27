"""Economy handlers — Strangler Fig domain module.

Contains empire summary, item/structure/citizen/upgrade/map/tile handlers.
"""
from __future__ import annotations

import logging
import math
from typing import Any, Callable, Optional

from gameserver.engine.building_boost import boost_cells, boost_tile_count
from gameserver.engine.structure_stats import effective_structure_stats, sell_refund_rate
from gameserver.models.footprints import resolve_footprint
from gameserver.models.messages import GameMessage, MapSaveRequest
from gameserver.models.tile_types import (
    SLOPE_TILE,
    TERRAIN_TILES,
    is_era_base_tile,
    paid_tile_count,
)
from gameserver.util.sprites import sprite_key

log = logging.getLogger(__name__)


def _svc() -> Any:
    from gameserver.network.handlers._core import _svc as _core_svc
    return _core_svc()


def _tile_type(v: Any) -> str:
    from gameserver.network.handlers._core import _tile_type as _core_tile_type
    return _core_tile_type(v)


def _tile_select(v: Any, item_default: str = 'first') -> str:
    from gameserver.network.handlers._core import _tile_select as _core_tile_select
    return _core_tile_select(v, item_default)


def _has_path_from_spawn_to_castle(tiles: Any) -> bool:
    from gameserver.network.handlers._core import _has_path_from_spawn_to_castle as _core_hpfsc
    return _core_hpfsc(tiles)


def _get_active_battles() -> Any:
    from gameserver.network.handlers._core import _active_battles
    return _active_battles


def _sync_battle_structures(battle: Any, tiles: dict[str, Any], items_dict: dict[str, Any]) -> list[int]:
    from gameserver.network.handlers.battle_task import _sync_battle_structures as _bss
    return _bss(battle, tiles, items_dict)


def build_rulers_catalog(rulers: dict[str, Any]) -> dict[str, Any]:
    """Serialize `rulers.yaml` for clients: skills incl. every level's effects.

    Shared by the authenticated item catalog (`handle_item_request`) and the
    public `GET /api/empire/rulers` used by the pre-login landing page, so both
    always describe rulers identically — the landing page cannot drift out of
    sync with the config the way a hardcoded copy did.
    """
    catalog: dict[str, Any] = {}
    for ruler_id, ruler_def in rulers.items():
        animation = ruler_def.get("animation", "").rstrip("/")
        catalog[ruler_id] = {
            "name": ruler_def.get("name", ruler_id),
            "description": ruler_def.get("description", ""),
            "splash": f"/{animation}_splash.webp",
            "icon": f"/{animation}.webp",
            # 3D model (logical path) and the battle sprite_key that identifies this ruler's critters
            "model": ruler_def.get("model", ""),
            "sprite_key": sprite_key(animation),
            "skills": {
                skill: {**ruler_def[f"{skill}_meta"], "levels": ruler_def.get(skill, [])}
                for skill in ("q", "w", "e", "r")
                if ruler_def.get(f"{skill}_meta")
            },
            "critter": {
                "speed_min": ruler_def.get("speed_min", 0.8),
                "speed_max": ruler_def.get("speed_max", 1.2),
                "health_min": ruler_def.get("health_min", 20),
                "health_max": ruler_def.get("health_max", 2000),
                "armour_min": ruler_def.get("armour_min", 0),
                "armour_max": ruler_def.get("armour_max", 19),
                "value_min": ruler_def.get("value_min", 10),
                "value_max": ruler_def.get("value_max", 1000),
                "damage_min": ruler_def.get("damage_min", 1),
                "damage_max": ruler_def.get("damage_max", 30),
                "animation": ruler_def.get("animation", ""),
            },
        }
    return catalog


async def handle_summary_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``summary_request`` — return full empire overview.

    Equivalent to the Java ``SummaryRequest`` → ``SummaryResponse`` flow
    that passes through the GameEngine.

    The response contains resources, citizens, buildings, research,
    structures, effects, artifacts, and life status.
    """
    from gameserver.network.handlers.auth import _build_empire_summary
    svc = _svc()
    # Use sender_uid from the authenticated session.
    # For unauthenticated (guest) connections, fall back to the
    # ``sender`` field in the message — this allows debug / test access.
    # Once auth is fully implemented, only sender_uid should be trusted.
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {
            "type": "summary_response",
            "error": f"No empire found for uid {target_uid}",
        }

    return _build_empire_summary(empire, target_uid)


async def handle_item_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``item_request`` — return available buildings, research & structures.

    Returns all buildings/knowledge/structures whose prerequisites are satisfied
    by the empire's completed items.
    """
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {
            "type": "item_response",
            "buildings": {},
            "knowledge": {},
            "structures": {},
        }

    # Completed items = buildings done + knowledge done + artifacts owned
    completed: set[str] = set()
    for iid, remaining in empire.buildings.items():
        if remaining <= 0:
            completed.add(iid)
    for iid, remaining in empire.knowledge.items():
        if remaining <= 0:
            completed.add(iid)
    completed.update(empire.artifacts)

    from gameserver.models.items import ItemType
    from gameserver.util.eras import ERA_ITEM_TO_INDEX, ERA_ORDER
    up = svc.upgrade_provider

    # Completing any knowledge/building of a higher era advances the empire
    # into that era (see EmpireService.get_current_era) — flag those items.
    current_era = svc.empire_service.get_current_era(empire)
    current_era_idx = ERA_ORDER.index(current_era) if current_era in ERA_ORDER else 0

    def _advances_era(item: Any) -> bool:
        return ERA_ITEM_TO_INDEX.get(item.era, 0) > current_era_idx

    buildings = {}
    for item in up.available_items(ItemType.BUILDING, completed):
        buildings[item.iid] = {
            "name": item.name,
            "description": item.description,
            "effort": item.effort,
            "costs": dict(item.costs),
            "requirements": list(item.requirements),
            "excludes": list(item.excludes),
            "effects": up.get_effects(item.iid),
            "effect_sources": up.effect_sources(item.iid),
            "boost_tiles": boost_tile_count(up, item.iid),
            "boost_cells": boost_cells(up, item.iid),
            "image": item.image,
            "model": item.model,
            "era": item.era,
            "footprint": [list(t) for t in resolve_footprint(item.footprint)],
            "placement": item.placement,
            "waterside": item.waterside,
            "builds_on": list(item.builds_on),
            "advances_era": _advances_era(item),
        }

    knowledge = {}
    for item in up.available_items(ItemType.KNOWLEDGE, completed):
        knowledge[item.iid] = {
            "name": item.name,
            "description": item.description,
            "effort": item.effort,
            "costs": dict(item.costs),
            "requirements": list(item.requirements),
            "excludes": list(item.excludes),
            "effects": dict(item.effects),
            "image": item.image,
            "era": item.era,
            "branch": item.branch,
            "branch_label": item.branch_label,
            "advances_era": _advances_era(item),
            "unlocks": [
                {"iid": u.iid, "name": u.name, "item_type": u.item_type.value}
                for u in up.unlocked_by(item.iid, completed)
            ],
        }

    # Structures (towers) — available based on research
    gc = svc.game_config
    su = gc.structure_upgrades if gc else None
    refund_rate = sell_refund_rate(gc, empire)
    structures = {}
    for item in up.available_items(ItemType.STRUCTURE, completed):
        structures[item.iid] = {
            "name": item.name,
            "description": item.description,
            "costs": dict(item.costs),
            "damage": item.damage,
            "range": item.range,
            "reload_time_ms": item.reload_time_ms,
            "shot_speed": item.shot_speed,
            "shot_type": item.shot_type,
            "select": item.select,
            "sprite": item.sprite,
            "model": item.model,
            "scale_factor": item.scale_factor,
            "requirements": list(item.requirements),
            "effects": dict(item.effects),
            "tower_type": item.tower_type,
            "era": item.era,
            # Server-computed values so clients never derive them:
            "effective": effective_structure_stats(item, empire.item_upgrades.get(item.iid, {}), su),
            "sell_refund": item.costs.get("gold", 0.0) * refund_rate,
        }

    # Critters — available based on research
    critters = {}
    for item in up.available_items(ItemType.CRITTER, completed):
        critters[item.iid] = {
            "name": item.name,
            "requirements": list(item.requirements),
            "health": item.health,
            "speed": item.speed,
            "armour": item.armour,
            "damage": item.critter_damage,
            "slots": item.slots,
            "is_boss": item.is_boss,
            "era": item.era,
            "critter_type": item.critter_type,
            "model": item.model,
        }

    # Full catalog — ALL items regardless of requirements, used by client
    # for "Required for" reverse-dependency mapping across the entire tech tree.
    catalog = {}
    for item in up.items.values():
        entry: dict[str, Any] = {
            "name": item.name,
            "item_type": item.item_type.value,
            "requirements": list(item.requirements),
            "era": item.era,
        }
        if item.item_type == ItemType.STRUCTURE:
            entry.update({
                "damage": item.damage,
                "range": item.range,
                "reload_time_ms": item.reload_time_ms,
                "costs": dict(item.costs),
                "effects": dict(item.effects),
                "description": item.description,
                "sprite": item.sprite,
                "model": item.model,
                "scale_factor": item.scale_factor,
                "select": item.select,
                "tower_type": item.tower_type,
                "shot_speed": item.shot_speed,
                "shot_type": item.shot_type,
            })
        elif item.item_type == ItemType.CRITTER:
            entry.update({
                "description": item.description,
                "value": item.value,
                "time_between_ms": item.time_between_ms,
                "capture": dict(item.capture),
                "bonus": dict(item.bonus),
                "health": item.health,
                "speed": item.speed,
                "armour": item.armour,
                "damage": item.critter_damage,
                "slots": item.slots,
                "is_boss": item.is_boss,
                "critter_type": item.critter_type,
                "spawn_on_death": dict(item.spawn_on_death or {}),
                "model": item.model,
            })
        elif item.item_type == ItemType.KNOWLEDGE:
            entry.update({
                "effort": item.effort,
                "costs": dict(item.costs),
                "effects": dict(item.effects),
                "description": item.description,
                "image": item.image,
                "excludes": list(item.excludes),
                "branch": item.branch,
                "branch_label": item.branch_label,
            })
        elif item.item_type == ItemType.BUILDING:
            entry.update({
                "effort": item.effort,
                "costs": dict(item.costs),
                "effects": up.get_effects(item.iid),
                "effect_sources": up.effect_sources(item.iid),
                "boost_tiles": boost_tile_count(up, item.iid),
                "boost_cells": boost_cells(up, item.iid),
                "description": item.description,
                "image": item.image,
                "excludes": list(item.excludes),
                "footprint": [list(t) for t in resolve_footprint(item.footprint)],
                "placement": item.placement,
                "waterside": item.waterside,
                "builds_on": list(item.builds_on),
                "model": item.model,
            })
        elif item.item_type == ItemType.ARTIFACT:
            entry.update({
                "effects": dict(item.effects),
                "description": item.description,
                "type": item.subtype or 'normal',
                "image": item.image,
            })
        catalog[item.iid] = entry

    rulers_catalog = build_rulers_catalog(svc.empire_service._rulers if svc.empire_service else {})

    return {
        "type": "item_response",
        "buildings": buildings,
        "knowledge": knowledge,
        "structures": structures,
        "critters": critters,
        "catalog": catalog,
        "rulers": rulers_catalog,
    }


async def handle_new_item(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``new_item`` — start building or researching an item.

    A building that is started for the first time must come with an anchor
    tile (``q``, ``r``): its footprint is validated and written to the hex map
    together with the build start. Resuming a paused building needs no tile.
    With ``buy_tiles`` the footprint tiles that are not owned yet are bought in the
    same step; if anything fails, neither tiles nor building are charged.

    Sends push notification (build_response) to client without request_id.
    Returns build_queue and research_queue so UI can update immediately.
    """
    svc = _svc()
    iid = getattr(message, "iid", "")
    q = getattr(message, "q", None)
    r = getattr(message, "r", None)
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    def _fail(error: str) -> dict[str, Any]:
        return {
            "type": "build_response",
            "success": False,
            "iid": iid,
            "error": error,
            "build_queue": empire.build_queue if empire else "",
            "research_queue": empire.research_queue if empire else "",
        }

    if empire is None:
        return _fail("No empire found")

    from gameserver.models.items import ItemType
    item = svc.upgrade_provider.get(iid) if svc.upgrade_provider else None
    needs_position = (
        item is not None
        and item.item_type == ItemType.BUILDING
        and item.placement == "tile"
        and iid not in empire.buildings
    )
    if needs_position and (q is None or r is None):
        return _fail("Position required: place the building on the map")

    async with svc.empire_service.mutation_lock(target_uid):
        battle = _get_active_battles().get(target_uid)
        to_buy: list[tuple[int, int]] = []
        prices: list[float] = []
        if needs_position:
            from gameserver.engine.building_placement import (
                REASON_OUTSIDE, PlacementChecker, check_placement, placed_predecessors,
            )
            assert item is not None and q is not None and r is not None
            predecessors = (
                placed_predecessors(empire.hex_map, item.builds_on, empire.buildings) if item.builds_on else None
            )
            reason = check_placement(
                empire.hex_map, iid, item.footprint, q, r, _battle_path_cells(battle), predecessors,
                _site_rule(svc),
            )
            if reason == REASON_OUTSIDE and getattr(message, "buy_tiles", False):
                frozen = _frozen_response("build_response")
                if frozen:
                    return _fail(frozen["error"])
                checker = PlacementChecker(
                    empire.hex_map, item.footprint, _battle_path_cells(battle), predecessors, iid,
                    _site_rule(svc))
                to_buy = checker.tiles_to_buy(q, r, _buildable_when_bought(svc, target_uid))
                if to_buy:
                    reason = None
                    prices = _tile_prices(svc, empire, to_buy)
                    total = sum(prices) + svc.empire_service.building_gold_cost(empire, item)
                    gold = empire.resources.get("gold", 0.0)
                    if gold < total:
                        return _fail(f"Not enough gold (need {total:.1f}, have {gold:.1f})")
            if reason:
                return _fail(f"Cannot place building: {reason}")

        error = svc.empire_service.build_item(empire, iid)
        if error:
            log.info("new_item failed uid=%d iid=%s: %s", target_uid, iid, error)
            return _fail(error)

        for (tile_q, tile_r), price in zip(to_buy, prices):
            _claim_tile(svc, empire, target_uid, tile_q, tile_r, price)
        if needs_position:
            assert item is not None and q is not None and r is not None
            _write_building(svc, empire, battle, iid, item.footprint, q, r, predecessors)

    log.info("new_item success uid=%d iid=%s", target_uid, iid)
    return {
        "type": "build_response",
        "success": True,
        "iid": iid,
        "error": "",
        "build_queue": empire.build_queue,
        "research_queue": empire.research_queue,
    }


def _tile_prices(svc: Any, empire: Any, cells: list[tuple[int, int]]) -> list[float]:
    """Price of each tile when they are bought one after the other."""
    first = paid_tile_count(empire.hex_map) + 1
    return [
        svc.empire_service.tile_price_for(empire, first + i)
        # buying clears forest and field
        * (svc.terrain.price_factor(svc.terrain.type_at(q, r)) if svc.terrain else 1.0)
        for i, (q, r) in enumerate(cells)
    ]


def _claim_tile(svc: Any, empire: Any, uid: int, q: int, r: int, tile_price: float) -> str:
    """Charge and add one (validated) tile to the territory. Returns its new type."""
    tile_key = f"{q},{r}"
    empire.resources['gold'] -= tile_price
    svc.telemetry.spend(uid, "tile", tile_price, key=tile_key)
    # Empty land, or the bridge or slope that is there
    new_type: str = (svc.terrain.bridge_tile(q, r) if svc.terrain else None) or (
        SLOPE_TILE if svc.terrain and svc.terrain.is_slope(q, r) else "empty")
    empire.hex_map[tile_key] = new_type
    svc.empire_service.invalidate_tile_index()
    log.info(f"Tile {tile_key} purchased by empire {empire.name} (uid={uid}) for {tile_price:.1f} gold")
    return new_type


def _site_rule(svc: Any) -> Callable[[str, Any], Optional[str]]:
    """``(iid, cells)`` -> why the building may not stand there, or None: ``waterside`` ones only next to a lake or
    river, with no tile on a slope."""
    from gameserver.engine.building_placement import REASON_SLOPE, REASON_WATER

    def check(iid: str, cells: Any) -> Optional[str]:
        item = svc.upgrade_provider.get(iid) if iid and svc.upgrade_provider else None
        if item is None or not item.waterside or not svc.terrain:
            return None
        if not svc.terrain.at_water(cells):
            return REASON_WATER
        return REASON_SLOPE if svc.terrain.on_slope(cells) else None
    return check


def _buildable_when_bought(svc: Any, uid: int) -> Callable[[int, int], bool]:
    """Predicate: ``(q, r)`` can be bought by ``uid`` and is empty land afterwards."""
    from gameserver.engine.terrain import IMPASSABLE
    owners = svc.empire_service.world_tile_owner()

    def check(q: int, r: int) -> bool:
        if owners.get((q, r), uid) != uid:
            return False
        terrain = svc.terrain
        return not terrain or not (
            terrain.type_at(q, r) in IMPASSABLE or terrain.bridge_tile(q, r) or terrain.is_slope(q, r))
    return check


def _purchase_info(svc: Any, empire: Any, uid: int, checker: Any, item_cost: float) -> dict[str, Any]:
    """``purchases`` of a spots response: anchors that only need tiles to be bought."""
    if _frozen_response(""):
        return {}
    purchases: dict[str, Any] = {}
    for (q, r), cells in checker.purchases(_buildable_when_bought(svc, uid)).items():
        tile_cost = sum(_tile_prices(svc, empire, cells))
        purchases[f"{q},{r}"] = {
            "tiles": [list(c) for c in cells],
            "tile_cost": round(tile_cost, 2),
            "item_cost": round(item_cost, 2),
            "total_cost": round(tile_cost + item_cost, 2),
        }
    return purchases


def _battle_path_cells(battle: Any) -> set[tuple[int, int]]:
    """Cells of the fixed critter path of an active battle (empty if none)."""
    if battle is None or not battle.critter_path:
        return set()
    return {(c.q, c.r) for c in battle.critter_path}


def _write_building(
    svc: Any, empire: Any, battle: Any, iid: str, footprint: str, q: int, r: int,
    predecessors: Optional[set[str]] = None,
) -> None:
    """Write the (validated) building tiles, then refresh index and battle.

    Covered predecessors are built over: their tiles leave the map, but they stay
    in the empire's buildings (they still count as built).
    """
    from gameserver.engine.building_placement import (
        footprint_cells, place_building, remove_building,
    )
    remove_building(empire.hex_map, iid)
    place_building(empire.hex_map, iid, footprint_cells(footprint, q, r), (q, r), predecessors or ())
    _refresh_after_move(svc, empire, battle, label="building")


def _refresh_after_move(svc: Any, empire: Any, battle: Any, label: str) -> None:
    """Refresh index, effects and battle after tiles of buildings or towers changed."""
    svc.empire_service.invalidate_tile_index()
    svc.empire_service.recalculate_effects(empire)  # building boosts depend on positions
    _sync_active_battle(svc, battle, empire.hex_map, label=label)


# How long a tower stays put after it was moved during a battle (battle time)
TOWER_MOVE_LOCK_MS = 10_000.0


def _tower_lock_error(battle: Any, *cells: tuple[int, int]) -> Optional[str]:
    """Error message if a tower on one of ``cells`` was moved too recently to be moved again."""
    if battle is None:
        return None
    remaining_ms = max(
        (s.move_locked_until_ms - battle.elapsed_ms
         for s in battle.structures.values() if (s.position.q, s.position.r) in cells),
        default=0.0,
    )
    if remaining_ms <= 0:
        return None
    return (f"This tower was just moved. During a battle it can be moved again in "
            f"{math.ceil(remaining_ms / 1000)} s.")


def _lock_moved_towers(battle: Any, *cells: tuple[int, int]) -> None:
    """Start the move lock for the towers that just arrived on ``cells`` (battle only)."""
    if battle is None:
        return
    for s in battle.structures.values():
        if (s.position.q, s.position.r) in cells:
            s.move_locked_until_ms = battle.elapsed_ms + TOWER_MOVE_LOCK_MS


def _frozen_response(kind: str) -> Optional[dict[str, Any]]:
    from gameserver.engine.global_state import is_season_reset_triggered
    if is_season_reset_triggered():
        return {"type": kind, "success": False, "error": "Season is frozen — map changes unavailable"}
    return None


def _placed_building_item(svc: Any, empire: Any, iid: str) -> tuple[Any, Optional[str]]:
    """(item, error) for a building that can be moved or queried for spots."""
    from gameserver.models.items import ItemType
    item = svc.upgrade_provider.get(iid) if svc.upgrade_provider else None
    if item is None or item.item_type != ItemType.BUILDING:
        return None, f"Unknown building: {iid}"
    if item.placement == "border":
        return None, f"{item.name} sits on the border of your empire and cannot be placed or moved"
    return item, None


async def handle_building_spots(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Valid anchor tiles for placing (or moving) a building.

    ``anchors`` lists every valid anchor ``[q, r]``; ``reasons`` maps each
    invalid candidate anchor ``"q,r"`` to a reason code. The footprint offsets
    are included so clients can draw the footprint without extra lookups.
    ``purchases`` (first placement only) lists the anchors that become valid by
    buying tiles, with the total cost.
    """
    svc = _svc()
    iid = getattr(message, "iid", "")
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {"success": False, "error": "No empire found"}
    item, error = _placed_building_item(svc, empire, iid)
    if error or item is None:
        return {"success": False, "error": error}

    from gameserver.engine.building_placement import (
        PlacementChecker, add_swaps, building_anchor, built_over, placed_predecessors, placement_spots,
    )
    battle = _get_active_battles().get(target_uid)
    current = building_anchor(empire.hex_map, iid)
    if current is None and iid in built_over(empire.buildings, svc.upgrade_provider.items):
        return {"success": False, "error": f"{item.name} has been built over and cannot be placed again"}
    # The chain only applies to the first placement (together with payment); once the
    # building has been started its predecessor is gone and must not be required again.
    chained = bool(item.builds_on) and iid not in empire.buildings
    predecessors = placed_predecessors(empire.hex_map, item.builds_on, empire.buildings) if chained else None
    site_rule = _site_rule(svc)
    spots = placement_spots(
        empire.hex_map, iid, item.footprint, _battle_path_cells(battle), predecessors, site_rule)
    purchases: dict[str, Any] = {}
    if iid not in empire.buildings:
        checker = PlacementChecker(
            empire.hex_map, item.footprint, _battle_path_cells(battle), predecessors, iid, site_rule)
        purchases = _purchase_info(
            svc, empire, target_uid, checker, svc.empire_service.building_gold_cost(empire, item))
    if current is not None:
        add_swaps(spots, empire.hex_map, item.footprint, current, _battle_path_cells(battle), site_rule)
    return {
        "success": True,
        "iid": iid,
        "footprint": [list(t) for t in resolve_footprint(item.footprint)],
        "current": list(current) if current else None,
        "builds_on": list(item.builds_on),
        "on_top_of": sorted(predecessors or ()),
        "purchases": purchases,
        **spots,
    }


async def handle_building_move(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Move a placed building to a new anchor tile (free of charge).

    Also places a building that was built before placement existed and has no
    position yet; it is subject to the same rules as a new one (chain included).
    """
    frozen = _frozen_response("building_move_response")
    if frozen:
        return frozen
    svc = _svc()
    iid = getattr(message, "iid", "")
    q = getattr(message, "q", None)
    r = getattr(message, "r", None)
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {"success": False, "error": "No empire found"}
    item, error = _placed_building_item(svc, empire, iid)
    if error or item is None:
        return {"success": False, "error": error}
    if q is None or r is None:
        return {"success": False, "error": "Position required"}

    from gameserver.engine.building_placement import (
        REASON_OCCUPIED, building_anchor, built_over, check_placement, swap_target, swap_tiles,
    )
    async with svc.empire_service.mutation_lock(target_uid):
        source = building_anchor(empire.hex_map, iid)
        placed = source is not None
        if not placed and iid not in empire.buildings:
            return {"success": False, "error": f"Building {iid} has not been built"}
        if not placed and iid in built_over(empire.buildings, svc.upgrade_provider.items):
            return {"success": False, "error": f"{item.name} has been built over and cannot be placed again"}
        battle = _get_active_battles().get(target_uid)
        # Paid for already: the chain was checked at the first placement, not again here
        site_rule = _site_rule(svc)
        reason = check_placement(
            empire.hex_map, iid, item.footprint, q, r, _battle_path_cells(battle), site_rule=site_rule)
        swapped = None
        if reason == REASON_OCCUPIED and source is not None:
            swapped = swap_target(
                empire.hex_map, item.footprint, source, q, r, _battle_path_cells(battle), site_rule)
        if swapped and source is not None:
            # A tower that gives way to the building is moved as well
            locked = _tower_lock_error(battle, (q, r))
            if locked:
                return {"success": False, "error": locked}
            swap_tiles(empire.hex_map, item.footprint, source, (q, r))
            _refresh_after_move(svc, empire, battle, label="building_swap")
            _lock_moved_towers(battle, source)
        elif reason:
            return {"success": False, "error": f"Cannot place building: {reason}"}
        else:
            _write_building(svc, empire, battle, iid, item.footprint, q, r)
        path_data = _current_path_data(battle, empire.hex_map)
    return {"success": True, "iid": iid, "path": path_data, "tiles": empire.hex_map}


def _placed_tower(svc: Any, empire: Any, q: Any, r: Any) -> tuple[Any, Optional[str]]:
    """(tile value, error) for a tower standing on ``(q, r)`` of the empire's map."""
    from gameserver.models.items import ItemType
    from gameserver.models.tile_types import NON_TOWER_TILE_TYPES
    if q is None or r is None:
        return None, "Position required"
    tile = (empire.hex_map or {}).get(f"{q},{r}")
    tower_type = _tile_type(tile)
    item = svc.upgrade_provider.get(tower_type) if svc.upgrade_provider and tower_type not in NON_TOWER_TILE_TYPES else None
    if item is None or item.item_type != ItemType.STRUCTURE:
        return None, f"No tower at {q},{r}"
    return tile, None


def _marker_kind(empire: Any, q: Any, r: Any) -> Optional[str]:
    """"spawnpoint" or "castle" if that marker stands on ``(q, r)``, else None."""
    kind = _tile_type((empire.hex_map or {}).get(f"{q},{r}"))
    return kind if kind in ("spawnpoint", "castle") else None


async def handle_tower_spots(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Valid tiles for a tower (one tile).

    With ``iid``: a tower that is not placed yet (every free tile of the territory).
    With ``(q, r)``: a placed tower that is moved (its own tile counts as free),
    or the spawnpoint / castle tile standing there.
    Same response shape as :func:`handle_building_spots`.
    """
    from gameserver.engine.building_placement import (
        PlacementChecker, add_swaps, marker_spots, new_tower_spots, tower_spots,
    )
    from gameserver.models.items import ItemType
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {"success": False, "error": "No empire found"}
    battle = _get_active_battles().get(target_uid)
    iid = getattr(message, "iid", "")
    if iid:
        item = svc.upgrade_provider.get(iid) if svc.upgrade_provider else None
        if item is None or item.item_type != ItemType.STRUCTURE:
            return {"success": False, "error": f"Unknown tower: {iid}"}
        spots = new_tower_spots(empire.hex_map, _battle_path_cells(battle))
        checker = PlacementChecker(empire.hex_map, "single", _battle_path_cells(battle))
        purchases = _purchase_info(svc, empire, target_uid, checker, item.costs.get("gold", 0.0))
        return {
            "success": True, "footprint": [[0, 0]], "current": None, "builds_on": [], "on_top_of": [],
            "purchases": purchases, **spots,
        }
    q = getattr(message, "q", None)
    r = getattr(message, "r", None)
    if _marker_kind(empire, q, r):
        if battle is not None:
            return {"success": False, "error": "Cannot move during a battle"}
        assert q is not None and r is not None
        spots = marker_spots(empire.hex_map, q, r, _site_rule(svc))
    else:
        _tile, error = _placed_tower(svc, empire, q, r)
        if error:
            return {"success": False, "error": error}
        assert q is not None and r is not None
        locked = _tower_lock_error(battle, (q, r))
        if locked:
            return {"success": False, "error": locked}
        spots = tower_spots(empire.hex_map, q, r, _battle_path_cells(battle))
        add_swaps(spots, empire.hex_map, "single", (q, r), _battle_path_cells(battle), _site_rule(svc))
    return {
        "success": True,
        "footprint": [[0, 0]],
        "current": [q, r],
        "builds_on": [],
        "on_top_of": [],
        **spots,
    }


async def handle_tower_move(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Move a tower from ``(from_q, from_r)`` to ``(q, r)`` (free of charge).

    Also moves the spawnpoint or castle tile (never during a battle); a one-tile
    building or tower on the target swaps places with it.

    The tower keeps its target mode. Battle rules apply as for placement: the
    target must be free, in the territory, off the active critter path, and must
    leave an open spawn→castle path.
    """
    frozen = _frozen_response("tower_move_response")
    if frozen:
        return frozen
    from gameserver.engine.building_placement import (
        REASON_OCCUPIED, PlacementChecker, map_without_tower, marker_reason, swap_target, swap_tiles,
    )
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {"success": False, "error": "No empire found"}
    from_q = getattr(message, "from_q", None)
    from_r = getattr(message, "from_r", None)
    q = getattr(message, "q", None)
    r = getattr(message, "r", None)

    async with svc.empire_service.mutation_lock(target_uid):
        marker = _marker_kind(empire, from_q, from_r)
        tile, error = (None, None) if marker else _placed_tower(svc, empire, from_q, from_r)
        if error:
            return {"success": False, "error": error}
        assert from_q is not None and from_r is not None
        if q is None or r is None:
            return {"success": False, "error": "Position required"}
        if (q, r) == (from_q, from_r):
            return {"success": True, "path": _current_path_data(_get_active_battles().get(target_uid), empire.hex_map), "tiles": empire.hex_map}

        battle = _get_active_battles().get(target_uid)
        if marker:
            if battle is not None:
                return {"success": False, "error": "Cannot move during a battle"}
            reason = marker_reason(empire.hex_map, (from_q, from_r), q, r, _site_rule(svc))
            if reason:
                return {"success": False, "error": f"Cannot move {marker}: {reason}"}
            swap_tiles(empire.hex_map, "single", (from_q, from_r), (q, r))
            _refresh_after_move(svc, empire, battle, label="marker_move")
            return {"success": True, "path": _current_path_data(battle, empire.hex_map), "tiles": empire.hex_map}

        locked = _tower_lock_error(battle, (from_q, from_r))
        if locked:
            return {"success": False, "error": locked}
        checker = PlacementChecker(map_without_tower(empire.hex_map, from_q, from_r), "single", _battle_path_cells(battle))
        reason = checker.reason(q, r)
        swapped = None
        if reason == REASON_OCCUPIED:
            swapped = swap_target(
                empire.hex_map, "single", (from_q, from_r), q, r, _battle_path_cells(battle), _site_rule(svc))
        if swapped:
            locked = _tower_lock_error(battle, (q, r))  # the swap partner may be a locked tower
            if locked:
                return {"success": False, "error": locked}
            swap_tiles(empire.hex_map, "single", (from_q, from_r), (q, r))
        elif reason:
            return {"success": False, "error": f"Cannot place tower: {reason}"}
        else:
            empire.hex_map[f"{from_q},{from_r}"] = "empty"
            empire.hex_map[f"{q},{r}"] = tile
        _refresh_after_move(svc, empire, battle, label="tower_move")
        # After a swap, a tower on the source tile has been moved too
        _lock_moved_towers(battle, (q, r), (from_q, from_r))
        path_data = _current_path_data(battle, empire.hex_map)
    return {"success": True, "path": path_data, "tiles": empire.hex_map}


async def handle_new_structure(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``new_structure`` — place a tower on the map.

    TODO: Implement in EmpireService.place_structure().
    """
    log.info("new_structure from uid=%d (not yet implemented)", sender_uid)
    return None


async def handle_delete_structure(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``delete_structure`` — remove a tower from the map.

    TODO: Implement in EmpireService.remove_structure().
    """
    log.info("delete_structure from uid=%d (not yet implemented)", sender_uid)
    return None


async def handle_set_structure_select(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Update targeting strategy for a tower.

    Updates the live BattleState structure immediately (if a battle is active)
    and persists the value into empire.hex_map so it survives the next save.
    Only the defender (map owner) is allowed to change targeting.
    """
    from gameserver.engine.global_state import is_season_reset_triggered
    if is_season_reset_triggered():
        return None

    select_val = getattr(message, 'select', 'first')
    if select_val not in ('first', 'last', 'random'):
        return None
    hex_q = getattr(message, 'hex_q', 0)
    hex_r = getattr(message, 'hex_r', 0)

    # Only the defender may change tower targeting.
    # Active battles are keyed by defender_uid, so this lookup implicitly
    # verifies that sender_uid is the defender.
    battle = _get_active_battles().get(sender_uid)
    # Also reject if a battle is active for this map but sender is NOT the defender.
    # (An attacker's uid would not be a key in _active_battles for their own attack.)
    # Additionally guard the hex_map persistence below so only the map owner is updated.
    svc = _svc()
    empire = svc.empire_service.get(sender_uid)
    if empire is None or empire.hex_map is None:
        log.warning("set_structure_select: sender %d has no empire/map — rejected", sender_uid)
        return None
    if battle:
        for s in battle.structures.values():
            if s.position.q == hex_q and s.position.r == hex_r:
                s.select = select_val
                break

    # Persist to hex_map so next battle starts with the correct select
    tile_key = f"{hex_q},{hex_r}"
    tile_val = empire.hex_map.get(tile_key)
    if tile_val is not None:
        tile_type = _tile_type(tile_val)
        if select_val == 'first':
            empire.hex_map[tile_key] = tile_type
        else:
            empire.hex_map[tile_key] = {'type': tile_type, 'select': select_val}

    return None  # fire-and-forget


async def handle_citizen_upgrade(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``citizen_upgrade`` — add one citizen.

    Sends push notification (citizen_upgrade_response) to client without request_id.
    """
    svc = _svc()
    log.info("citizen_upgrade request from uid=%d", sender_uid)
    empire = svc.empire_service.get(sender_uid)
    if empire is None:
        log.warning("citizen_upgrade failed: no empire found for uid=%d", sender_uid)
        return {
            "type": "citizen_upgrade_response",
            "success": False,
            "error": "Empire not found",
        }
    error = svc.empire_service.upgrade_citizen(empire)
    if error:
        log.info("citizen_upgrade failed uid=%d: %s", sender_uid, error)
        return {
            "type": "citizen_upgrade_response",
            "success": False,
            "error": error,
        }
    log.info("citizen_upgrade success uid=%d", sender_uid)
    return {
        "type": "citizen_upgrade_response",
        "success": True,
        "citizens": dict(empire.citizens),
    }


async def handle_change_citizen(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``change_citizen`` — redistribute citizens among roles.

    Sends push notification (change_citizen_response) to client without request_id.
    """
    svc = _svc()
    log.info("change_citizen request from uid=%d", sender_uid)
    empire = svc.empire_service.get(sender_uid)
    if empire is None:
        log.warning("change_citizen failed: no empire found for uid=%d", sender_uid)
        return {
            "type": "change_citizen_response",
            "success": False,
            "error": "Empire not found",
        }

    citizens = getattr(message, "citizens", {})
    error = svc.empire_service.change_citizens(empire, citizens)
    if error:
        log.info("change_citizen failed uid=%d: %s", sender_uid, error)
        return {
            "type": "change_citizen_response",
            "success": False,
            "error": error,
        }

    log.info("change_citizen success uid=%d: %s", sender_uid, citizens)
    return {
        "type": "change_citizen_response",
        "success": True,
        "citizens": dict(empire.citizens),
    }


async def handle_upgrade_structure(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``upgrade_structure`` — upgrade a tower on the map.

    TODO: Check requirements & resources, replace structure with upgrade.
    """
    log.info("upgrade_structure from uid=%d (not yet implemented)", sender_uid)
    return None


async def handle_increase_life(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``increase_life`` — increase max life by 1.

    TODO: Check culture cost (progressive), check life cap from effects.
    """
    log.info("increase_life from uid=%d (not yet implemented)", sender_uid)
    return None


async def handle_map_load_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Load the hex map for the current empire."""
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {
            "type": "map_load_response",
            "tiles": {},
            "error": f"No empire found for uid {target_uid}",
        }

    # Get hex_map from Empire object (or use empty dict if not present)
    hex_map = getattr(empire, 'hex_map', {}) or {}

    # Compute and return the path so the client never needs to pathfind itself
    from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
    computed_path = find_path_from_spawn_to_castle(hex_map)
    path_data = [[c.q, c.r] for c in computed_path] if computed_path else None

    return {
        "type": "map_load_response",
        "tiles": hex_map,
        "path": path_data,
    }


def _sync_active_battle(svc: Any, battle: Any, tiles: dict[str, Any], label: str) -> None:
    """Sync structures into the defender's active battle (if one is running)."""
    if battle is None:
        return
    items_dict = svc.upgrade_provider.items if svc.upgrade_provider else {}
    new_sids = _sync_battle_structures(battle, tiles, items_dict)
    if not new_sids:
        return
    log.info("[%s] Synced %d new/changed structures into active battle bid=%d",
             label, len(new_sids), battle.bid)
    # Broadcast updated structure list to all observers
    structure_update_msg = {
        "type": "structure_update",
        "bid": battle.bid,
        "structures": [
            {
                "sid": s.sid,
                "iid": s.iid,
                "q": s.position.q,
                "r": s.position.r,
                "damage": s.damage,
                "range": s.range,
                "select": s.select,
                "shot": s.shot, "shot_scale": s.shot_scale, "shot_arc": s.shot_arc,
            }
            for s in battle.structures.values()
        ],
    }
    if svc.server:
        import asyncio
        for uid in battle.observer_uids:
            asyncio.create_task(svc.server.send_to(uid, structure_update_msg))


def _current_path_data(battle: Any, tiles: dict[str, Any]) -> list[list[int]]:
    """Path for the client to display.

    During an active battle the critter path is fixed, so the displayed path
    never changes while critters are moving. Otherwise it is recomputed.
    """
    if battle is not None and battle.critter_path:
        return [[c.q, c.r] for c in battle.critter_path]
    from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
    computed_path = find_path_from_spawn_to_castle(tiles)
    return [[c.q, c.r] for c in computed_path] if computed_path else []


def _terrain_save_error(svc: Any, old_tiles: dict[str, Any], tiles: dict[str, Any]) -> Optional[str]:
    """Terrain rules for a whole-map save: bridges and slopes stay what they are, and
    a save cannot claim water, rock, or what has to be bought (forest, bridge, slope)."""
    for key, value in old_tiles.items():
        if _tile_type(value) in TERRAIN_TILES and _tile_type(tiles.get(key, 'void')) != _tile_type(value):
            what = "slope" if _tile_type(value) == SLOPE_TILE else "bridge"
            return f"The {what} at {key} cannot be changed"
    for key, value in tiles.items():
        kind = _tile_type(value)
        old = _tile_type(old_tiles.get(key, 'void'))
        if kind in TERRAIN_TILES and old != kind:
            what = "slope" if kind == SLOPE_TILE else "bridge"
            return f"No {what} can be placed at {key}"
        if kind == 'void' or old != 'void' or svc.terrain is None:
            continue
        try:
            q, r = (int(v) for v in key.split(","))
        except ValueError:
            continue
        terrain_type = svc.terrain.type_at(q, r)
        if terrain_type not in ("grass", "field"):
            return f"Tile {key} is {terrain_type} and cannot be claimed here"
        if svc.terrain.is_slope(q, r):
            return f"Tile {key} is a slope and cannot be claimed here"
    return None


async def handle_map_save_request(
    message: MapSaveRequest, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Save the hex map for the current empire.

    The map data is stored in the empire object. It will be persisted
    automatically during the next regular state save (e.g., on shutdown).
    """
    from gameserver.engine.global_state import is_season_reset_triggered
    if is_season_reset_triggered():
        return {
            "type": "map_save_response",
            "success": False,
            "error": "Season is frozen — map changes unavailable",
        }

    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning(f"Map save failed: No empire found for uid {target_uid}")
        return {
            "type": "map_save_response",
            "success": False,
            "error": f"No empire found for uid {target_uid}",
        }

    # Safety guard: reject if sender is currently observing someone else's battle.
    # This prevents accidental (or malicious) overwrite of the sender's own map
    # with foreign tile data loaded during spectating.
    _active_battles = _get_active_battles()
    for _b in _active_battles.values():
        if (
            sender_uid in _b.observer_uids
            and _b.defender is not None
            and _b.defender.uid != sender_uid
        ):
            log.warning(
                "[map_save] Rejected: uid=%d is currently observing battle bid=%d (defender=%d)",
                sender_uid, _b.bid, _b.defender.uid,
            )
            return {
                "type": "map_save_response",
                "success": False,
                "error": "Cannot save map while spectating another battle",
            }

    # Get tiles from typed message model
    raw_tiles = message.tiles or {}

    # Normalize: accept both {"0,0": "type"} and {"0,0": {"type": ..., "select": ...}}
    # Per-tile select overrides are kept when they differ from the default "first".
    tiles = {}
    for k, v in raw_tiles.items():
        if isinstance(v, dict):
            tile_type = v.get('type', 'empty')
            select_val = v.get('select', 'first')
            tiles[k] = {'type': tile_type, 'select': select_val} if select_val != 'first' else tile_type
        else:
            tiles[k] = v

    # Building tiles are server-owned: the editor can neither add nor remove them.
    from gameserver.engine.building_placement import reconcile_building_tiles
    building_error = reconcile_building_tiles(empire.hex_map or {}, tiles)
    if building_error:
        return {"type": "map_save_response", "success": False, "error": building_error}

    terrain_error = _terrain_save_error(svc, empire.hex_map or {}, tiles)
    if terrain_error:
        return {"type": "map_save_response", "success": False, "error": terrain_error}

    # -- Validation --------------------------------------------------
    type_counts: dict[str, int] = {}
    for v in tiles.values():
        t = _tile_type(v)
        type_counts[t] = type_counts.get(t, 0) + 1

    # An era base (BASE_*) takes the castle's place; it need not be finished yet.
    base_count = sum(1 for v in tiles.values() if is_era_base_tile(v))
    spawnpoint_count = type_counts.get('spawnpoint', 0)
    errors: list[str] = []

    if base_count == 0:
        errors.append("Map must contain at least one era base (BASE_*)")
    if spawnpoint_count == 0:
        errors.append("Kein Spawnpoint platziert")

    # Void tiles must not be overwritten
    old_tiles_for_void = empire.hex_map or {}
    for tile_key, tile_val in tiles.items():
        if _tile_type(tile_val) != 'void' and _tile_type(old_tiles_for_void.get(tile_key, '')) == 'void':
            errors.append(f"Cannot place '{_tile_type(tile_val)}' on a void tile at {tile_key}")
            break

    # Newly-claimed tiles must not already belong to another empire.
    # (handle_buy_tile_request already checks this for single-tile purchases;
    # the map editor can claim many tiles at once via this endpoint and must
    # be checked the same way against the global tile-ownership index.) Checked
    # independent of whether the tile was explicitly 'void' or simply absent
    # from this empire's own map — either way, this empire never owned it.
    if not errors:
        world_owner = svc.empire_service.world_tile_owner()
        for tile_key, tile_val in tiles.items():
            if _tile_type(tile_val) == 'void':
                continue
            try:
                tq, tr = (int(v) for v in tile_key.split(","))
            except (ValueError, AttributeError):
                continue
            other_uid = world_owner.get((tq, tr))
            if other_uid is not None and other_uid != target_uid:
                errors.append(f"Tile {tile_key} belongs to another empire")
                break

    # Check path connectivity (only when both castle and spawnpoint exist)
    if not errors and not _has_path_from_spawn_to_castle(tiles):
        errors.append("Weg verbaut – kein Pfad vom Spawnpoint zum Castle")

    if errors:
        log.warning(
            "Map validation failed for %s (uid=%s): %s",
            empire.name, target_uid, "; ".join(errors),
        )
        return {
            "type": "map_save_response",
            "success": False,
            "error": "; ".join(errors),
        }

    # -- Reject new structures on the active critter path during battle --
    battle = _active_battles.get(target_uid)
    if battle is not None and battle.critter_path:
        path_keys = {f"{c.q},{c.r}" for c in battle.critter_path}
        old_tiles = empire.hex_map or {}
        from gameserver.models.items import ItemType as _ItemType
        structure_iids_check = {
            item.iid
            for item in svc.upgrade_provider.get_by_type(_ItemType.STRUCTURE)
        }
        for tile_key, tile_val in tiles.items():
            tile_type = _tile_type(tile_val)
            if tile_key in path_keys and tile_type in structure_iids_check:
                old_type = _tile_type(old_tiles.get(tile_key, ''))
                if old_type != tile_type:
                    return {
                        "type": "map_save_response",
                        "success": False,
                        "error": f"Cannot place tower on active critter path at {tile_key}",
                    }

    # -- Structure cost check ----------------------------------------
    from gameserver.models.items import ItemType as _ItemType
    structure_iids = {
        item.iid
        for item in svc.upgrade_provider.get_by_type(_ItemType.STRUCTURE)
    }
    old_tiles = empire.hex_map or {}
    total_gold_cost = 0.0
    placed_costs: dict[str, float] = {}
    for tile_key, tile_val in tiles.items():
        tile_type = _tile_type(tile_val)
        if tile_type in structure_iids:
            old_type = _tile_type(old_tiles.get(tile_key, ''))
            if old_type != tile_type:
                # New or changed structure tile — charge placement cost
                item = svc.upgrade_provider.get(tile_type)
                if item:
                    total_gold_cost += item.costs.get("gold", 0.0)
                    placed_costs[tile_type] = (
                        placed_costs.get(tile_type, 0.0) + item.costs.get("gold", 0.0))
    if total_gold_cost > 0:
        current_gold = empire.resources.get("gold", 0.0)
        if current_gold < total_gold_cost:
            return {
                "type": "map_save_response",
                "success": False,
                "error": f"Not enough gold (need {total_gold_cost:.0f}, have {current_gold:.0f})",
            }
        empire.resources["gold"] -= total_gold_cost
        for placed_iid, amount in placed_costs.items():
            svc.telemetry.spend(target_uid, "tower", amount, key=placed_iid)
        _towers_placed = sum(
            1 for tile_key, tile_val in tiles.items()
            if _tile_type(tile_val) in structure_iids
            and _tile_type(old_tiles.get(tile_key, '')) != _tile_type(tile_val)
        )
        if _towers_placed > 0 and svc.database is not None:
            import asyncio as _asyncio
            _asyncio.ensure_future(svc.database.record_empire_stat(target_uid, towers_placed=_towers_placed))
        log.info(
            "Empire %d: deducted %.0f gold for new structure placement",
            target_uid, total_gold_cost,
        )

    # -- Sell refund: structures removed in this save ----------------
    cfg = svc.empire_service._gc if hasattr(svc.empire_service, '_gc') else None
    refund_rate = sell_refund_rate(cfg, empire)
    total_refund = 0.0
    for tile_key, old_val in old_tiles.items():
        old_type = _tile_type(old_val)
        if old_type in structure_iids:
            new_type = _tile_type(tiles.get(tile_key, 'empty'))
            if new_type != old_type:
                # Structure was removed or replaced — refund for removal
                item = svc.upgrade_provider.get(old_type)
                if item:
                    total_refund += item.costs.get("gold", 0.0) * refund_rate
    if total_refund > 0:
        empire.resources["gold"] = empire.resources.get("gold", 0.0) + total_refund
        svc.telemetry.gain(target_uid, "tower_refund", total_refund)
        _towers_sold = sum(
            1 for tile_key, old_val in old_tiles.items()
            if _tile_type(old_val) in structure_iids
            and _tile_type(tiles.get(tile_key, 'empty')) != _tile_type(old_val)
        )
        if _towers_sold > 0 and svc.database is not None:
            import asyncio as _asyncio
            _asyncio.ensure_future(svc.database.record_empire_stat(target_uid, towers_sold=_towers_sold))
        log.info(
            "Empire %d: refunded %.0f gold for sold structures (rate=%.0f%%)",
            target_uid, total_refund, refund_rate * 100,
        )

    # -- Persist -----------------------------------------------------
    tile_count = len(tiles)
    empire.hex_map = tiles
    svc.empire_service.invalidate_tile_index()
    log.info(f"Map saved for empire {empire.name} (uid={target_uid}): {tile_count} tiles")

    battle = _active_battles.get(target_uid)
    _sync_active_battle(svc, battle, tiles, label="map_save")
    path_data = _current_path_data(battle, tiles)

    return {
        "type": "map_save_response",
        "success": True,
        "path": path_data,
        "tiles": empire.hex_map,
    }


async def handle_buy_tile_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Buy a void tile and convert it to empty land.

    Cost: TBD (currently free)
    """
    from gameserver.engine.global_state import is_season_reset_triggered
    if is_season_reset_triggered():
        return {
            "type": "buy_tile_response",
            "success": False,
            "error": "Season is frozen — map changes unavailable",
        }

    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {
            "type": "buy_tile_response",
            "success": False,
            "error": f"No empire found for uid {target_uid}",
        }

    q = getattr(message, 'q', None)
    r = getattr(message, 'r', None)

    if q is None or r is None:
        return {
            "type": "buy_tile_response",
            "success": False,
            "error": "Missing tile coordinates (q, r)",
        }

    tile_key = f"{q},{r}"

    # Serialize against any other concurrent resource-spending request for this
    # empire (e.g. a duplicated/retried buy-tile submission) so the void-check
    # below and the gold deduction + tile write happen as one atomic unit —
    # otherwise two racing requests could both see the tile as void and both
    # charge gold for it.
    async with svc.empire_service.mutation_lock(target_uid):
        hex_map = getattr(empire, 'hex_map', {}) or {}

        # Check if tile exists and is void
        current_type = hex_map.get(tile_key, 'void')
        if current_type != 'void':
            return {
                "type": "buy_tile_response",
                "success": False,
                "error": f"Tile {tile_key} is not a void tile (current type: {current_type})",
            }

        # Check if the tile is already claimed by another empire using the world tile index
        world_owner = svc.empire_service.world_tile_owner()
        owner_uid = world_owner.get((q, r))
        if owner_uid is not None and owner_uid != target_uid:
            return {
                "type": "buy_tile_response",
                "success": False,
                "error": "This tile belongs to another empire",
            }

        # Require adjacency to an existing owned (non-void) tile to keep territory contiguous
        neighbor_offsets = ((1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1))
        has_owned_neighbor = any(
            _tile_type(hex_map.get(f"{q + dq},{r + dr}", 'void')) != 'void'
            for dq, dr in neighbor_offsets
        )
        if not has_owned_neighbor:
            return {
                "type": "buy_tile_response",
                "success": False,
                "error": "Tile must be adjacent to one of your existing tiles",
            }

        from gameserver.engine.terrain import IMPASSABLE
        terrain_type = svc.terrain.type_at(q, r) if svc.terrain else "grass"
        if terrain_type in IMPASSABLE:
            return {
                "type": "buy_tile_response",
                "success": False,
                "error": f"This tile is {terrain_type} and cannot be bought",
            }

        # Calculate cost based on number of already purchased tiles
        [tile_price] = _tile_prices(svc, empire, [(q, r)])

        # Check if player has enough gold
        current_gold = empire.resources.get('gold', 0.0)
        if current_gold < tile_price:
            return {
                "type": "buy_tile_response",
                "success": False,
                "error": f"Not enough gold (need {tile_price:.1f}, have {current_gold:.1f})",
            }

        new_type = _claim_tile(svc, empire, target_uid, q, r, tile_price)

        return {
            "type": "buy_tile_response",
            "success": True,
            "tile_key": tile_key,
            "new_type": new_type,
            "cost": round(tile_price, 2),
        }


async def handle_buy_item_upgrade(
    iid: str, stat: str, sender_uid: int,
) -> dict[str, Any]:
    """Buy one level of a stat upgrade for a tower or critter type."""
    svc = _svc()
    empire = svc.empire_service.get(sender_uid)
    if empire is None:
        return {"success": False, "error": f"No empire found for uid {sender_uid}"}

    item = svc.upgrade_provider.items.get(iid) if svc.upgrade_provider else None
    if item is None:
        return {"success": False, "error": f"Unknown item: {iid}"}

    from gameserver.engine.workshop import MAX_UPGRADE_LEVEL, applicable_stats
    valid_stats = [v.stat for v in applicable_stats(item)]
    if not valid_stats:
        return {"success": False, "error": f"Item {iid} is not upgradeable"}
    # effect_duration/effect_value only exist for towers whose shot effects carry
    # a matching key — a level on any other tower would never apply in combat.
    if stat not in valid_stats:
        if stat in ("effect_duration", "effect_value"):
            return {"success": False, "error": f"{iid} has no effect that '{stat}' would modify"}
        return {"success": False, "error": f"Invalid stat '{stat}' for {iid} (valid: {sorted(valid_stats)})"}

    current_level = empire.item_upgrades.get(iid, {}).get(stat, 0)
    if current_level >= MAX_UPGRADE_LEVEL:
        return {"success": False, "error": f"Stat '{stat}' is already at max level ({MAX_UPGRADE_LEVEL})"}

    price = svc.empire_service._item_upgrade_price(empire, iid, stat)
    current_gold = empire.resources.get("gold", 0.0)
    if current_gold < price:
        return {"success": False, "error": f"Not enough gold (need {price:.1f}, have {current_gold:.1f})"}

    empire.resources["gold"] -= price
    svc.telemetry.spend(sender_uid, "workshop", price, key=iid)
    iid_upgrades = empire.item_upgrades.setdefault(iid, {})
    iid_upgrades[stat] = iid_upgrades.get(stat, 0) + 1
    new_level = iid_upgrades[stat]
    next_price = svc.empire_service._item_upgrade_price(empire, iid, stat)

    log.info("Item upgrade: uid=%d iid=%s stat=%s → level %d for %.1f gold", sender_uid, iid, stat, new_level, price)

    if svc.database is not None:
        import asyncio as _asyncio
        from gameserver.models.items import ItemType as _ItemType
        all_items = svc.upgrade_provider.items if svc.upgrade_provider else {}
        if item.item_type == _ItemType.CRITTER:
            total = sum(
                sum(levels.values())
                for iid2, levels in empire.item_upgrades.items()
                if all_items.get(iid2) and all_items[iid2].item_type == _ItemType.CRITTER
            )
            _asyncio.ensure_future(svc.database.record_empire_stat_max(sender_uid, "critter_upgrade_levels", total))
        elif item.item_type == _ItemType.STRUCTURE:
            total = sum(
                sum(levels.values())
                for iid2, levels in empire.item_upgrades.items()
                if all_items.get(iid2) and all_items[iid2].item_type == _ItemType.STRUCTURE
            )
            _asyncio.ensure_future(svc.database.record_empire_stat_max(sender_uid, "tower_upgrade_levels", total))

    return {
        "success": True,
        "iid": iid,
        "stat": stat,
        "new_level": new_level,
        "cost": round(price, 2),
        "gold": round(empire.resources.get("gold", 0.0), 2),
        "next_price": round(next_price, 2),
        "item_upgrades": dict(empire.item_upgrades),
    }


def handle_workshop_request(sender_uid: int) -> dict[str, Any]:
    """Workshop rows for the empire: unlocked towers / critters with upgrade
    levels, current and next stat values and the price of the next level."""
    from gameserver.engine.workshop import MAX_UPGRADE_LEVEL, workshop_view
    svc = _svc()
    empire = svc.empire_service.get(sender_uid)
    if empire is None:
        return {"error": f"No empire found for uid {sender_uid}"}
    completed = {iid for iid, rem in empire.buildings.items() if rem <= 0}
    completed |= {iid for iid, rem in empire.knowledge.items() if rem <= 0}
    items = list(svc.upgrade_provider.items.values()) if svc.upgrade_provider else []
    view = workshop_view(
        empire, items, completed, svc.game_config,
        lambda iid: svc.empire_service._item_upgrade_price(empire, iid, ""),
        svc.empire_service._item_era_index,
    )
    return {
        "unlocked": empire.get_effect("enable_workshop", 0.0) > 0,
        "max_level": MAX_UPGRADE_LEVEL,
        "gold": round(empire.resources.get("gold", 0.0), 2),
        **view,
    }
