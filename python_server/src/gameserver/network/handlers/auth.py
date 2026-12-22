"""Auth / Account handlers — Strangler Fig domain module.

Contains authentication, signup, and empire-creation handlers.
"""
from __future__ import annotations

import hashlib
import json
import logging
from typing import Any, Optional, TYPE_CHECKING

if TYPE_CHECKING:
    from gameserver.main import Services

from gameserver.engine.building_boost import (
    BOOST_EFFECT_KEYS, boost_building_effects, boost_tower_stats, building_boosters, find_boosters, is_boostable,
)
from gameserver.engine.structure_stats import effective_structure_stats
from gameserver.models.items import ItemType
from gameserver.models.messages import GameMessage
from gameserver.models.tile_types import BUILDING_TILE, CASTLE_TILE_TYPE, tile_kind
import gameserver.engine.global_state as _gs
from gameserver.settings import settings as _settings

log = logging.getLogger(__name__)

# The base every new empire starts with. It stands on the map where the castle used to be.
START_BASE_IID = "BASE_STONE"

# mypy strict requires explicit __all__ for underscore-prefixed re-exports
__all__ = [
    "handle_auth_request", "handle_signup", "handle_create_empire",
    "_build_empire_summary", "_build_session_state", "_create_empire_for_new_user",
    "_world_castle_centers", "_build_end_rally_info", "handle_effect_sources_request",
]


def _svc() -> "Services":
    from gameserver.network.handlers._core import _svc as _core_svc
    return _core_svc()


def _world_castle_centers(empire_service: Any) -> set[tuple[int, int]]:
    """Return all empire castle centers in world coordinates.

    Spawn spacing is measured against castle centers only. Other tiles such as
    spawnpoints or empty ground should not push a new empire farther away.
    """
    if empire_service is None:
        return set()

    centers: set[tuple[int, int]] = set()
    for empire in empire_service.all_empires.values():
        for key, tile in empire.hex_map.items():
            if tile_kind(tile) != CASTLE_TILE_TYPE:
                continue
            try:
                q, r = (int(v) for v in key.split(","))
            except (TypeError, ValueError, AttributeError):
                continue
            centers.add((q, r))
    return centers


def _artifact_protected(empire: Any) -> "dict[str, bool]":
    import datetime as _dt
    retention_secs = empire.get_effect("artifact_retention_time", 0.0)
    if retention_secs <= 0:
        return {}
    now = _dt.datetime.now(_dt.timezone.utc)
    result: dict[str, bool] = {}
    for iid in empire.artifacts:
        acq_str = empire.artifact_acquired_at.get(iid, "")
        if not acq_str:
            result[iid] = False
            continue
        try:
            acq_dt = _dt.datetime.fromisoformat(acq_str)
            age_secs = (now - acq_dt).total_seconds()
            result[iid] = age_secs < retention_secs
        except Exception:
            result[iid] = False
    return result


def _ruler_aura_effects(svc: Any) -> "dict[str, float]":
    return dict(svc.empire_service._gc.ruler_aura_effects)


def _ruler_skill_info(empire: Any, svc: Any) -> dict[str, Any]:
    """XP thresholds and progress, skill-up state per skill, free points and whether
    the ruler may be replaced — server-computed so clients never re-derive them."""
    from gameserver.engine.ruler_skills import MAX_RULER_LEVEL, free_points, skill_max_level, skill_up_state
    r = empire.ruler
    level = svc.empire_service.ruler_level_from_xp(r.xp)
    levels = {"q": r.q, "w": r.w, "e": r.e, "r": r.r}
    skill_up = {}
    for skill in levels:
        st = skill_up_state(level, levels, skill)
        skill_up[skill] = {"can": st.can, "muted": st.muted, "hint": st.hint, "max_level": skill_max_level(skill)}
    es = svc.empire_service
    xp_start = sum(es.ruler_xp_for_level(lvl) for lvl in range(2, level + 1))
    xp_step = es.ruler_xp_for_level(level + 1)
    return {
        "next_level_xp": xp_step,
        "level_xp_start": xp_start,
        "xp_target": xp_start + xp_step,
        "level_progress": min(1.0, max(0.0, (r.xp - xp_start) / xp_step)) if xp_step > 0 else 1.0,
        "max_level": MAX_RULER_LEVEL,
        "at_max_level": level >= MAX_RULER_LEVEL,
        # No ruler chosen yet: there is nobody to spend a point on
        "free_points": free_points(level, levels) if r.type else 0,
        "skill_up": skill_up,
        "can_change": r.r == 0,  # locked once the R skill was learned (see ruler/change)
    }


def _ruler_unlock_source(svc: Any) -> "dict[str, str] | None":
    """The building or research that unlocks rulers (also while it is not available yet)."""
    from gameserver.models.items import ItemType
    for item_type, kind in ((ItemType.BUILDING, "building"), (ItemType.KNOWLEDGE, "research")):
        for item in svc.upgrade_provider.get_by_type(item_type) if svc.upgrade_provider else []:
            if item.effects.get("ruler_unlock", 0) > 0:
                return {"kind": kind, "name": item.name}
    return None


def _ruler_combat_stats(empire: Any, svc: Any) -> "dict[str, Any] | None":
    from gameserver.engine.empire_service import ruler_critter_stats
    ruler_type = empire.ruler.type if empire.ruler else None
    if not ruler_type or not svc.empire_service:
        return None
    ruler_cfg = svc.empire_service._rulers.get(ruler_type)
    if not ruler_cfg:
        return None
    level = svc.empire_service.ruler_level_from_xp(empire.ruler.xp)
    s = ruler_critter_stats(ruler_cfg, level, curve=svc.empire_service._gc.ruler_level_curve)
    return {"health": s["health"], "armour": s["armour"], "speed": s["speed"], "damage": s["damage"]}


def _build_end_rally_info(gc: Any, empire_service: Any = None) -> dict[str, Any]:
    """Return end-rally status dict for the client."""
    from gameserver.engine.global_state import (
        get_end_criterion_activated, is_end_rally_active, end_rally_seconds_remaining,
        get_end_criterion_empire_uid, get_end_criterion_empire_name,
    )
    from gameserver.network.rest_api import _item_names, culture_leader_names
    if gc is None:
        return {"active": False, "effects": {}, "seconds_remaining": 0.0}
    activated = get_end_criterion_activated()
    active = is_end_rally_active(gc)
    leader_names = culture_leader_names(empire_service)
    return {
        "active": active,
        "effects": dict(gc.end_rally_effects) if active else {},
        "seconds_remaining": round(end_rally_seconds_remaining(gc), 0) if active else 0.0,
        "activated_at": activated.isoformat() if activated else None,
        "end_criterion": gc.end_criterion,
        "end_criterion_name": _item_names.get(gc.end_criterion, gc.end_criterion),
        "triggered_by_uid": get_end_criterion_empire_uid(),
        "triggered_by_name": get_end_criterion_empire_name(),
        # Pooled: an allied team leads as a unit, so this can name two empires.
        "culture_leader_name": " & ".join(leader_names),
        "culture_leader_names": leader_names,
    }


def _build_session_state(uid: int) -> dict[str, Any]:
    """Build a dict describing restorable session state for *uid*.

    Includes:
    - ``active_battles``: list of attack IDs the user is involved in
      (so the client can re-register as observer).
    - ``has_active_siege``: whether the user is under siege.
    """
    svc = _svc()
    attack_svc = svc.attack_service
    assert attack_svc is not None

    active_battles: list[dict[str, Any]] = []
    for a in attack_svc.get_incoming(uid):
        active_battles.append({
            "attack_id": a.attack_id,
            "role": "defender",
            "phase": a.phase.value if hasattr(a.phase, "value") else str(a.phase),
        })
    for a in attack_svc.get_outgoing(uid):
        active_battles.append({
            "attack_id": a.attack_id,
            "role": "attacker",
            "phase": a.phase.value if hasattr(a.phase, "value") else str(a.phase),
        })

    return {
        "active_battles": active_battles,
    }


def map_revision(hex_map: Optional[dict[str, Any]]) -> str:
    """Fingerprint of a hex map; a client reloads its map when this changes."""
    data = json.dumps(hex_map or {}, sort_keys=True)
    return hashlib.sha1(data.encode(), usedforsecurity=False).hexdigest()[:16]


def _build_empire_summary(empire: Any, uid: int) -> dict[str, Any]:
    """Build a complete empire summary for a given UID.

    Used by both handle_summary_request() and handle_auth_request().
    Returns the full empire state including resources, buildings, research,
    structures, and ongoing attacks.
    """
    svc = _svc()
    assert svc.empire_service is not None
    assert svc.attack_service is not None

    # Active builds: buildings with remaining effort > 0
    active_buildings = {
        iid: round(remaining, 1)
        for iid, remaining in empire.buildings.items()
        if remaining > 0
    }
    completed_buildings = [
        iid for iid, remaining in empire.buildings.items()
        if remaining <= 0
    ]

    from gameserver.engine.building_placement import built_over
    replaced_buildings = sorted(built_over(
        empire.buildings, svc.upgrade_provider.items if svc.upgrade_provider else {},
    ))

    # Active research: knowledge with remaining effort > 0
    active_research = {
        iid: round(remaining, 1)
        for iid, remaining in empire.knowledge.items()
        if remaining > 0
    }
    completed_research = [
        iid for iid, remaining in empire.knowledge.items()
        if remaining <= 0
    ]

    # Structures summary — derived from hex_map, not the legacy empire.structures
    # dict, which is never populated by the modern map-composer placement flow
    # (buy_tile/save_map only write hex_map). Same construction battle-start
    # code uses (see network/handlers/battle.py::_send_battle_setup).
    from gameserver.models.hex import HexCoord
    from gameserver.models.structure import structure_from_item
    from gameserver.network.handlers._core import _tile_select, _tile_type

    structures_list = []
    hex_map_items = svc.upgrade_provider.items if svc.upgrade_provider else {}
    placed_tower_iids: set[str] = set()
    structure_sid = 1
    for tile_key, tile_val in empire.hex_map.items():
        tile_type = _tile_type(tile_val)
        item = hex_map_items.get(tile_type)
        if item is None:
            continue
        placed_tower_iids.add(tile_type)
        q, r = map(int, tile_key.split(","))
        s = structure_from_item(
            sid=structure_sid, iid=tile_type, position=HexCoord(q, r),
            item=item, select_override=_tile_select(tile_val, getattr(item, "select", "first")),
        )
        structures_list.append({
            "sid": s.sid,
            "iid": s.iid,
            "position": {"q": s.position.q, "r": s.position.r},
            "damage": s.damage,
            "range": s.range,
        })
        structure_sid += 1

    # Ongoing attacks
    from gameserver.network.handlers._core import _active_battles

    _battle_svc: list[Any] = []

    def _attack_waves(a: Any, att_emp: Any) -> tuple[int, dict[str, Any] | None]:
        """Wave count and first wave (critter name + count) of an attack's army."""
        army = next((x for x in att_emp.armies if x.aid == a.army_aid), None) if att_emp else None
        if army is not None and army.waves:
            if not _battle_svc:
                from gameserver.engine.battle_service import BattleService
                assert svc.empire_service is not None
                _battle_svc.append(BattleService(
                    items=svc.upgrade_provider.items if svc.upgrade_provider else {},
                    gc=svc.empire_service._gc,
                    rulers=svc.empire_service._rulers,
                ))
            name, count = _battle_svc[0].describe_wave(army.waves[0])
            return len(army.waves), {"iid": army.waves[0].iid, "critter_name": name, "critter_count": count}
        fake = getattr(a, "fake_wave_info", None)  # spy: the disguised army's first wave
        if fake:
            return fake["total_waves"], {k: fake[k] for k in ("iid", "critter_name", "critter_count")}
        return 0, None

    def _attack_dto(a: Any) -> dict[str, Any]:
        assert svc.empire_service is not None
        _att_emp = svc.empire_service.get(a.attacker_uid)
        if a.army_name_override:
            _army_name = a.army_name_override
            _with_ruler = False
        else:
            _army_name = ""
            _with_ruler = False
            if _att_emp:
                _ruler_iids = set(svc.empire_service._rulers.keys())
                for _arm in _att_emp.armies:
                    if _arm.aid == a.army_aid:
                        _army_name = _arm.name
                        _with_ruler = any(w.iid in _ruler_iids for w in _arm.waves)
                        break
        _battle = _active_battles.get(a.defender_uid)
        _elapsed = round(_battle.elapsed_ms / 1000, 1) if _battle else 0.0
        _wave_count, _first_wave = _attack_waves(a, _att_emp)
        return {
            "attack_id": a.attack_id,
            "attacker_uid": a.attacker_uid,
            "defender_uid": a.defender_uid,
            "army_aid": a.army_aid,
            "army_name": _army_name,
            "attacker_username": "",  # resolved client-side from empires list
            "phase": a.phase.value,
            "eta_seconds": round(a.eta_seconds, 1),
            "total_eta_seconds": round(a.total_eta_seconds, 1),
            "siege_remaining_seconds": round(a.siege_remaining_seconds, 1),
            "total_siege_seconds": round(a.total_siege_seconds, 1),
            "is_spy": a.is_spy,
            "battle_elapsed_seconds": _elapsed,
            "with_ruler": _with_ruler,
            "wave_count": _wave_count,
            "first_wave": _first_wave,
        }

    attacks_incoming = [_attack_dto(a) for a in svc.attack_service.get_incoming(uid)]
    attacks_outgoing = [_attack_dto(a) for a in svc.attack_service.get_outgoing(uid)]

    # Count purchased tiles (non-void tiles in hex_map)
    hex_map = getattr(empire, 'hex_map', {}) or {}
    purchased_tile_count = sum(1 for tile_type in hex_map.values() if tile_type != 'void')
    next_tile_price = svc.empire_service.tile_price_for(empire, purchased_tile_count + 1)

    next_citizen_price = svc.empire_service.citizen_price_for(empire, sum(empire.citizens.values()) + 1)

    # Count armies
    army_count = len(empire.armies)
    next_army_price = svc.empire_service._army_price(army_count + 1)

    # Count total waves across all armies
    total_waves = sum(len(army.waves) for army in empire.armies)
    next_wave_price = svc.empire_service.wave_price_for(empire, total_waves + 1)
    # Critter slot price is wave-specific (based on slots in that wave)
    # Show base price for first slot as reference
    base_critter_slot_price = svc.empire_service._critter_slot_price(1)

    boosts = _boost_info(empire)

    return {
        "type": "summary_response",
        "boosts": boosts,
        "uid": empire.uid,
        "name": empire.name,
        "resources": {k: round(v, 2) for k, v in empire.resources.items()},
        "income_per_hour": {
            k: round(v * 3600.0, 2) for k, v in svc.empire_service.income_per_second(empire).items()
        },
        "citizens": dict(empire.citizens),
        "citizen_price": round(next_citizen_price, 2),
        "tile_price": round(next_tile_price, 2),
        "map_rev": map_revision(empire.hex_map),
        "army_price": round(next_army_price, 2),
        "wave_price": round(next_wave_price, 2),
        "critter_slot_price": round(base_critter_slot_price, 2),
        "citizen_effect": svc.empire_service.effective_citizen_effect(empire),
        "building_gold_modifier": svc.empire_service.building_gold_modifier(empire),
        "base_gold": svc.empire_service._base_gold,
        "base_culture": svc.empire_service._base_culture,
        "base_build_speed": svc.empire_service._base_build_speed,
        "base_research_speed": svc.empire_service._base_research_speed,
        "base_siege_construction_speed_per_army_modifier": svc.empire_service._siege_construction_per_army,
        "base_restore_life": svc.empire_service._base_restore_life,
        "tower_sell_refund": getattr(svc.game_config, 'tower_sell_refund', 0.3) if svc.game_config else 0.3,
        "max_life": empire.max_life,
        "effects": dict(empire.effects),
        "artifacts": list(empire.artifacts),
        "artifact_acquired_at": dict(empire.artifact_acquired_at),
        "artifact_protected": _artifact_protected(empire),
        "buildings": dict(empire.buildings),  # iid -> remaining effort
        "knowledge": dict(empire.knowledge),  # iid -> remaining effort
        "active_buildings": active_buildings,
        "completed_buildings": completed_buildings,
        "built_over_buildings": replaced_buildings,  # finished, but replaced on the map by a successor
        "active_research": active_research,
        "completed_research": completed_research,
        "build_queue": empire.build_queue,
        "research_queue": empire.research_queue,
        "structures": structures_list,
        "army_count": len(empire.armies),
        "spy_count": len(empire.spies),
        "attacks_incoming": attacks_incoming,
        "attacks_outgoing": attacks_outgoing,
        "travel_time_seconds": round(max(1.0, (svc.attack_service._era_travel_offset(empire) + empire.get_effect("travel_offset", 0.0)) * (1.0 - empire.get_effect("travel_time_modifier", 0.0))), 0),
        "era_travel_base_seconds": round(svc.attack_service._era_travel_offset(empire), 0),
        "base_artifact_steal_victory": svc.game_config.base_artifact_steal_victory if svc.game_config else 0.0,
        "base_artifact_steal_defeat": svc.game_config.base_artifact_steal_defeat if svc.game_config else 0.0,
        "alliances_enabled": svc.game_config.alliances_enabled if svc.game_config else True,
        "alliance_culture_cost": svc.game_config.alliance_culture_cost if svc.game_config else 0.0,
        "current_era": svc.empire_service.get_current_era(empire),
        # Alias of current_era: ai_players bots read this key everywhere.
        "era": svc.empire_service.get_current_era(empire),
        "item_upgrades": {iid: dict(stats) for iid, stats in empire.item_upgrades.items()},
        # Next per-iid item-upgrade price (cost is independent of which stat is
        # bought — it depends only on the item's era and total levels already on
        # the iid). Covers placed towers, placed wave critters, and any
        # already-upgraded item, so the client/bots can weigh a workshop
        # upgrade against other spending without re-deriving the formula.
        # Stat "damage" is a representative valid stat.
        "item_upgrade_prices": {
            iid: round(svc.empire_service._item_upgrade_price(empire, iid, "damage"), 2)
            for iid in (
                placed_tower_iids
                | {w.iid for a in empire.armies for w in a.waves if w.iid}
                | set(empire.item_upgrades.keys())
            )
        },
        "end_rally": _build_end_rally_info(svc.game_config, svc.empire_service),
        "ruler": {
            "name": empire.ruler.name,
            "type": empire.ruler.type,
            "xp": empire.ruler.xp,
            "level": svc.empire_service.ruler_level_from_xp(empire.ruler.xp),
            "q": empire.ruler.q,
            "w": empire.ruler.w,
            "e": empire.ruler.e,
            "r": empire.ruler.r,
            "aura_choice": empire.ruler.aura_choice,
            "aura_effects": _ruler_aura_effects(svc),
            "combat_stats": _ruler_combat_stats(empire, svc),
            **_ruler_skill_info(empire, svc),
            "unlock_source": _ruler_unlock_source(svc),
        },
        "ruler_effects": svc.empire_service.get_ruler_effects(empire),
        "season_number": _gs.get_season_number(),
        "season_title": _gs.get_season_title(),
        "next_season_start": _gs.get_next_season_start(),
        "next_season_leadtime": _gs.get_next_season_leadtime(svc.game_config.season_leadtime) if svc.game_config else "",
        "next_season_title": _gs.get_next_season_title(),
        "game_frozen": _gs.is_season_reset_triggered(),
        "is_dev": _settings.is_dev,
    }


def handle_effect_sources_request(uid: int) -> dict[str, Any]:
    """Return a per-effect-key breakdown of all effect sources for the empire."""
    svc = _svc()
    assert svc.empire_service is not None
    empire = svc.empire_service.get(uid)
    if empire is None:
        return {}

    # result[effect_key][category] = value or dict[iid, value]
    result: dict[str, dict[str, Any]] = {}

    def _add(key: str, category: str, value: float, iid: Optional[str] = None) -> None:
        if value == 0.0:
            return
        if key not in result:
            result[key] = {}
        if iid is not None:
            bucket = result[key].setdefault(category, {})
            bucket[iid] = round(bucket.get(iid, 0.0) + value, 6)
        else:
            result[key][category] = round(result[key].get(category, 0.0) + value, 6)

    upgrades = svc.empire_service._upgrades

    # Buildings (same values as recalculate_effects: replaced ones count through their successor)
    boosted = building_boosters(empire.hex_map, find_boosters(empire.hex_map, empire.buildings, upgrades))
    completed = {iid for iid, remaining in empire.buildings.items() if remaining <= 0}
    for iid in completed:
        boost = sum(b.building_value for b in boosted.get(iid, []))
        for key, value in upgrades.get_effects(iid).items():
            if key in BOOST_EFFECT_KEYS:
                continue
            _add(key, "buildings", value * (1.0 + boost) if is_boostable(key) else value, iid)
            if boost and value and is_boostable(key):
                result[key].setdefault("boosted", []).append(iid)

    # Knowledge / research
    for iid, remaining in empire.knowledge.items():
        if remaining <= 0:
            for key, value in upgrades.get_effects(iid).items():
                _add(key, "knowledge", value, iid)

    # Artifacts
    for iid in empire.artifacts:
        for key, value in upgrades.get_effects(iid).items():
            _add(key, "artifacts", value, iid)

    # Era effects
    era_key = svc.empire_service.get_current_era(empire)
    era_effects_all = getattr(svc.empire_service._gc, "era_effects", {})
    for key, value in era_effects_all.get(era_key, {}).items():
        _add(key, "era", float(value))

    # End-rally effects
    if svc.game_config is not None:
        from gameserver.engine.global_state import is_end_rally_active
        if is_end_rally_active(svc.game_config):
            for key, value in svc.game_config.end_rally_effects.items():
                _add(key, "end_rally", float(value))

    # Ruler effects
    for key, value in svc.empire_service.get_ruler_effects(empire).items():
        _add(key, "ruler", value)

    # Alliance (ally rulers' ally_effects)
    for key, value in svc.empire_service.get_ally_effects(empire).items():
        _add(key, "alliance", value)

    # Trophies
    upgrades_map = svc.empire_service._upgrades
    for iid in empire.trophies:
        for key, value in upgrades_map.get_effects(iid).items():
            _add(key, "trophies", value, iid)

    # Citizens
    citizen_effect = svc.empire_service.effective_citizen_effect(empire)
    merchant = empire.citizens.get("merchant", 0)
    artist = empire.citizens.get("artist", 0)
    scientist = empire.citizens.get("scientist", 0)
    if merchant:
        _add("gold_modifier", "citizens", merchant * citizen_effect)
    if artist:
        _add("culture_modifier", "citizens", artist * citizen_effect)
    if scientist:
        _add("research_speed_modifier", "citizens", scientist * citizen_effect)

    return result


def _boost_info(empire: Any) -> dict[str, Any]:
    """Building boosts with all boosted values, so the client derives nothing.

    ``sources``: boost area per boosting building. ``buildings`` / ``towers``:
    boosted values per building IID / per tower tile ``"q,r"``.
    """
    from gameserver.network.handlers._core import _tile_type

    svc = _svc()
    assert svc.empire_service is not None
    upgrades = svc.empire_service._upgrades
    su = svc.game_config.structure_upgrades if svc.game_config else None
    boosters = find_boosters(empire.hex_map, empire.buildings, upgrades)

    buildings: dict[str, Any] = {}
    for iid, hits in building_boosters(empire.hex_map, boosters).items():
        value = sum(b.building_value for b in hits)
        own = upgrades.get_effects(iid)
        effects = {k: v for k, v in boost_building_effects(own, value).items() if is_boostable(k)}
        if effects:
            buildings[iid] = {"value": value, "sources": [b.iid for b in hits], "effects": effects}

    towers: dict[str, Any] = {}
    for key, tile in empire.hex_map.items():
        item = upgrades.items.get(_tile_type(tile))
        if item is None or item.item_type != ItemType.STRUCTURE:
            continue
        q, r = (int(v) for v in key.split(","))
        hits = [b for b in boosters if b.active and b.tower_value > 0 and (q, r) in b.cells]
        if not hits:
            continue
        value = sum(b.tower_value for b in hits)
        stats = effective_structure_stats(item, empire.item_upgrades.get(item.iid, {}), su)
        towers[key] = {
            "value": value, "sources": [b.iid for b in hits], **boost_tower_stats(stats, value),
        }

    return {
        "sources": {
            b.iid: {"active": b.active, "cells": sorted(b.cells)} for b in boosters
        },
        "buildings": buildings,
        "towers": towers,
    }


async def _create_empire_for_new_user(uid: int, username: str, empire_name: str) -> None:
    """Create and register a fresh Empire for a newly signed-up user.

    Starting resources and max_life are taken from game_config so that
    changes to game.yaml are reflected without touching handler code.
    Called by both the WebSocket handler and the REST signup endpoint.
    The initial tiles are shifted to the empire's assigned global spawn position.
    """
    from gameserver.models.empire import Empire
    from gameserver.models.hex import HexCoord, spiral_slot
    from gameserver.util.hex_math import hex_distance
    svc = _svc()
    assert svc.empire_service is not None
    starting_res = dict(svc.game_config.starting_resources) if svc.game_config else {"gold": 0.0, "culture": 0.0, "life": 10.0}
    starting_max_life = svc.game_config.starting_max_life if svc.game_config else 10.0

    # Deterministic spawn position: the Nth empire normally gets the Nth slot
    # of an expanding hex spiral. As a safety net against index drift (e.g.
    # empires removed by admin/season-wipe shifting the count), verify the
    # candidate tiles keep at least `spacing` hex distance from every
    # currently-owned tile — not just other empires' castles — and if not,
    # advance to the next spiral slot until one is clear.
    spacing = svc.game_config.empire_spawn_spacing if svc.game_config else 11
    index = sum(1 for eu in svc.empire_service.all_empires if eu not in (0, 100))
    owned_castles = _world_castle_centers(svc.empire_service)

    while True:
        slot = spiral_slot(index)
        oq, or_ = slot.q * spacing, slot.r * spacing
        castle = HexCoord(oq, or_)
        if all(
            hex_distance(castle, HexCoord(tq, tr)) >= spacing
            for tq, tr in owned_castles
        ):
            break
        index += 1

    log.info("New empire uid=%d spawn offset q=%d r=%d (spacing=%d, index=%d)", uid, oq, or_, spacing, index)
    empire = Empire(
        uid=uid,
        name=empire_name or f"{username}'s Empire",
        buildings={"INIT": 0.0, START_BASE_IID: 0.0},
        resources=starting_res,
        max_life=starting_max_life,
        # Five tiles: base and spawnpoint with one free tile between them, plus
        # two free tiles beside that line as room for a first detour.
        hex_map={
            f"{oq},{or_}": {"type": BUILDING_TILE, "iid": START_BASE_IID, "anchor": True},
            f"{oq},{or_ + 1}": "empty",
            f"{oq},{or_ + 2}": "spawnpoint",
            f"{oq + 1},{or_}": "empty",
            f"{oq + 1},{or_ + 1}": "empty",
        },
    )
    svc.empire_service.register(empire)
    svc.telemetry.player_joined(uid, empire.name)


async def handle_auth_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``auth_request`` — authenticate a player.

    On successful auth the response includes ``session_state`` so
    the client knows which subscriptions to restore (e.g. battle
    observer registrations that were lost during a reconnect).
    """
    svc = _svc()
    assert svc.auth_service is not None
    assert svc.empire_service is not None
    username = getattr(message, "username", "")
    password = getattr(message, "password", "")

    uid = await svc.auth_service.login(username, password)
    if uid is not None:
        # Gather restorable session state for the reconnecting client
        session_state = _build_session_state(uid)

        # Fetch summary immediately so client has fresh state after login
        empire = svc.empire_service.get(uid)
        summary_data = _build_empire_summary(empire, uid) if empire else None

        return {
            "type": "auth_response",
            "success": True,
            "uid": uid,
            "reason": "",
            "session_state": session_state,
            "summary": summary_data,
        }
    return {
        "type": "auth_response",
        "success": False,
        "uid": 0,
        "reason": "Invalid username or password",
    }


async def handle_signup(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``signup`` — create a new account."""
    svc = _svc()
    assert svc.auth_service is not None
    username = getattr(message, "username", "")
    password = getattr(message, "password", "")
    email = getattr(message, "email", "")
    empire_name = getattr(message, "empire_name", "")

    result = await svc.auth_service.signup(username, password, email, empire_name)
    if isinstance(result, int):
        log.info("Signup success: user=%s uid=%d", username, result)
        await _create_empire_for_new_user(result, username, empire_name)
        return {
            "type": "signup_response",
            "success": True,
            "uid": result,
            "reason": "",
        }
    # result is an error string
    log.info("Signup failed: user=%s reason=%s", username, result)
    return {
        "type": "signup_response",
        "success": False,
        "uid": 0,
        "reason": result,
    }


async def handle_create_empire(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``create_empire`` — create a fresh empire for a UID.

    TODO: Create Empire object, register in EmpireService.
    """
    log.info("create_empire from uid=%d (not yet implemented)", sender_uid)
    return None
