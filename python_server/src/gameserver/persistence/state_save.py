"""State save — serializes full game state to YAML.

On server shutdown the complete game state is written to a YAML file
so it can be restored on startup.  Models whose logic is not yet
implemented are marked with TODO comments in the serializer.
"""

from __future__ import annotations

import logging
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any, Optional

import yaml

from gameserver.engine.global_state import (
    get_end_criterion_activated,
    get_end_criterion_empire_uid,
    get_end_criterion_empire_name,
    get_relic_state,
    get_season_number,
    get_season_title,
    get_this_season_start_date,
    get_next_season_start,
    get_next_season_title,
    is_season_reset_triggered,
    is_season_snapshot_done,
    is_season_wipe_done,
    get_season_leadtime,
)
from gameserver.models.army import Army, CritterWave, SpyArmy
from gameserver.models.attack import Attack
from gameserver.models.battle import BattleState
from gameserver.models.critter import Critter
from gameserver.models.empire import Empire
from gameserver.models.hex import HexCoord
from gameserver.models.shot import Shot
from gameserver.models.structure import Structure

log = logging.getLogger(__name__)

# Default path for the state file (relative to working directory)
DEFAULT_STATE_PATH = "state.yaml"


# ===================================================================
# Public API
# ===================================================================


async def save_state(
    empires: dict[int, Empire],
    attacks: Optional[list[Attack]] = None,
    battles: Optional[list[BattleState]] = None,
    path: str = DEFAULT_STATE_PATH,
) -> None:
    """Serialize the entire game state to a YAML file.

    Args:
        empires: All registered empires keyed by uid.
        attacks: Active attacks (may be empty if AttackService not yet implemented).
        battles: Running battles (may be empty if BattleService not yet implemented).
        path: Output file path.
    """
    state: dict[str, Any] = {
        "meta": _serialize_meta(),
        "global": _serialize_global(),
        "empires": [_serialize_empire(e) for e in empires.values()],
        "attacks": [_serialize_attack(a) for a in (attacks or [])],
        "battles": [_serialize_battle(b) for b in (battles or [])],
    }

    out = Path(path)
    tmp = out.with_suffix(".yaml.tmp")
    content = yaml.dump(state, default_flow_style=False, allow_unicode=True, sort_keys=False)
    try:
        tmp.write_text(content, encoding="utf-8")
        tmp.replace(out)
    except OSError:
        # bind-mounted single files don't support atomic rename — write in place
        out.write_text(content, encoding="utf-8")
    except Exception:
        # Unexpected error (e.g. yaml serialization failure) — log, clean up tmp, re-raise
        log.exception("Failed to save game state to %s", path)
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise
    else:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
    log.debug("Game state saved to %s (%d empires, %d attacks, %d battles)",
              path, len(empires), len(attacks or []), len(battles or []))


# ===================================================================
# Meta
# ===================================================================

def _serialize_meta() -> dict[str, Any]:
    return {
        "version": 1,
        "saved_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "saved_at_unix": time.time(),
    }


# ===================================================================
# Global state
# ===================================================================

def _serialize_global() -> dict[str, Any]:
    eca = get_end_criterion_activated()
    lt = get_season_leadtime()
    d: dict[str, Any] = {
        "season_number": get_season_number(),
        "season_title": get_season_title(),
        "this_season_start_date": get_this_season_start_date(),
        "next_season_start": get_next_season_start(),
        "next_season_title": get_next_season_title(),
        "game_frozen": is_season_reset_triggered(),
        "season_snapshot_done": is_season_snapshot_done(),
        "season_wipe_done": is_season_wipe_done(),
        "end_criterion_activated": eca.isoformat() if eca is not None else None,
        "end_criterion_empire_uid": get_end_criterion_empire_uid(),
        "end_criterion_empire_name": get_end_criterion_empire_name(),
    }
    if lt is not None:
        d["season_leadtime"] = lt
    d["relics"] = asdict(get_relic_state())
    return d


# ===================================================================
# HexCoord helpers
# ===================================================================

def _hex(c: HexCoord) -> dict[str, int]:
    return {"q": c.q, "r": c.r}


def _hex_list(coords: list[HexCoord]) -> list[dict[str, int]]:
    return [_hex(c) for c in coords]


def _hex_set(coords: set[HexCoord]) -> list[dict[str, int]]:
    return sorted([_hex(c) for c in coords], key=lambda h: (h["q"], h["r"]))


# ===================================================================
# Empire & sub-models
# ===================================================================

def _serialize_empire(empire: Empire) -> dict[str, Any]:
    return {
        "uid": empire.uid,
        "name": empire.name,
        "resources": dict(empire.resources),
        "buildings": dict(empire.buildings),
        "build_queue": empire.build_queue,
        "knowledge": dict(empire.knowledge),
        "research_queue": empire.research_queue,
        "citizens": dict(empire.citizens),
        "effects": dict(empire.effects),
        "item_upgrades": {iid: dict(stats) for iid, stats in empire.item_upgrades.items()},
        "artifacts": [
            {"iid": iid, "acquired_at": empire.artifact_acquired_at.get(iid, "1970-01-01T00:00:00+00:00")}
            for iid in empire.artifacts
        ],
        "max_life": empire.max_life,
        "rewarded_eras": list(empire.rewarded_eras),
        "ai_heat": empire.ai_heat,
        "ai_heat_era": empire.ai_heat_era,
        "structures": {
            sid: _serialize_structure(s)
            for sid, s in empire.structures.items()
        },
        "armies": [_serialize_army(a) for a in empire.armies],
        "spies": [_serialize_spy_army(s) for s in empire.spies],
        "bosses": {
            iid: _serialize_critter(c)
            for iid, c in empire.bosses.items()
        },
        "hex_map": _serialize_editor_hex_map(empire.hex_map) if hasattr(empire, 'hex_map') else [],
        "ruler": {
            "name": empire.ruler.name,
            "type": empire.ruler.type,
            "xp": empire.ruler.xp,
            "level": empire.ruler.level,
            "q": empire.ruler.q,
            "w": empire.ruler.w,
            "e": empire.ruler.e,
            "r": empire.ruler.r,
            "aura_choice": empire.ruler.aura_choice,
        } if empire.ruler.type else {},
        "is_bot": empire.is_bot,
    }


def _serialize_structure(s: Structure) -> dict[str, Any]:
    return {
        "sid": s.sid,
        "iid": s.iid,
        "position": _hex(s.position),
        "damage": s.damage,
        "range": s.range,
        "reload_time_ms": s.reload_time_ms,
        "shot_speed": s.shot_speed,
        "shot_type": s.shot_type,
        "shot_sprite": s.shot_sprite,
        "shot_sprite_scale": s.shot_sprite_scale,
        "projectile_y_offset": s.projectile_y_offset,
        "shot": s.shot,
        "shot_scale": s.shot_scale,
        "shot_arc": s.shot_arc,
        "effects": dict(s.effects),
        # Transient battle state — not persisted in empire context:
        # focus_cid, reload_remaining_ms are battle-only
    }


def _serialize_critter(c: Critter) -> dict[str, Any]:
    return {
        "cid": c.cid,
        "iid": c.iid,
        "health": c.health,
        "max_health": c.max_health,
        "speed": c.speed,
        "armour": c.armour,
        "path": _hex_list(c.path),
        "path_progress": c.path_progress,
        "capture": dict(c.capture),
        "bonus": dict(c.bonus),
        "spawn_on_death": dict(c.spawn_on_death),
        "slow_remaining_ms": c.slow_remaining_ms,
        "slow_speed": c.slow_speed,
        "burn_remaining_ms": c.burn_remaining_ms,
        "burn_dps": c.burn_dps,
        "level": c.level,
        "xp": c.xp,
        "is_boss": c.is_boss,
        "scale": c.scale,
        "sprite_y_offset": c.sprite_y_offset,
        "sprite_key": c.sprite_key,
        "value": c.value,
        "damage": c.damage,
        "slots": c.slots,
        "owner_uid": c.owner_uid,
        "reached_goal": c.reached_goal,
        "is_ruler": c.is_ruler,
        "aura_radius": c.aura_radius,
        "aura_effects": dict(c.aura_effects),
    }


def _serialize_critter_wave(wave: CritterWave) -> dict[str, Any]:
    return {
        "wave_id": wave.wave_id,
        "iid": wave.iid,
        "slots": wave.slots,
        "max_era": wave.max_era,
        "num_critters_spawned": wave.num_critters_spawned,
        "next_critter_ms": wave.next_critter_ms,
        "relic_iid": wave.relic_iid,
    }


def _serialize_army(army: Army) -> dict[str, Any]:
    return {
        "aid": army.aid,
        "uid": army.uid,
        "name": army.name,
        "waves": [_serialize_critter_wave(w) for w in army.waves],
        "siege_corruption_enabled": army.siege_corruption_enabled,
    }


def _serialize_spy_army(spy: SpyArmy) -> dict[str, Any]:
    return {
        "aid": spy.aid,
        "uid": spy.uid,
        "options": dict(spy.options),
    }


def _serialize_editor_hex_map(hex_map: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert editor hex_map from dict format {"q,r": "type"} to list format.
    
    Converts the internal representation used by composer.js to the
    persistent YAML list format. Handles None or invalid inputs gracefully.
    """
    if hex_map is None:
        return []
    
    result = []
    try:
        for key in sorted(hex_map.keys()):
            try:
                q, r = map(int, key.split(','))
                tile_type = hex_map[key]
                result.append({
                    "q": q,
                    "r": r,
                    "type": tile_type
                })
            except (ValueError, AttributeError, TypeError):
                # Skip invalid keys (log but don't fail)
                log.debug(f"Skipping invalid hex_map key: {key}")
                continue
    except Exception as e:
        log.warning(f"Error serializing editor_hex_map: {e}")
        return []
    
    return result


# ===================================================================
# Attack
# ===================================================================

def _serialize_attack(attack: Attack) -> dict[str, Any]:
    """Serialize an attack."""
    return {
        "attack_id": attack.attack_id,
        "attacker_uid": attack.attacker_uid,
        "defender_uid": attack.defender_uid,
        "army_aid": attack.army_aid,
        "phase": attack.phase.value,
        "eta_seconds": attack.eta_seconds,
        "total_eta_seconds": attack.total_eta_seconds,
        "siege_remaining_seconds": attack.siege_remaining_seconds,
        "total_siege_seconds": attack.total_siege_seconds,
        "is_spy": attack.is_spy,
        "army_name_override": attack.army_name_override,
    }


# ===================================================================
# Battle
# ===================================================================

def _serialize_shot(shot: Shot) -> dict[str, Any]:
    return {
        "damage": shot.damage,
        "target_cid": shot.target_cid,
        "source_sid": shot.source_sid,
        "effects": dict(shot.effects),
        "flight_remaining_ms": shot.flight_remaining_ms,
        "origin": _hex(shot.origin) if shot.origin else None,
    }


def _serialize_battle(battle: BattleState) -> dict[str, Any]:
    """Serialize a running battle including full runtime state for resumption."""
    return {
        "bid": battle.bid,
        "defender_uid": battle.defender.uid if battle.defender else 0,
        "attacker_uids": list(battle.attacker_uids),
        "attack_ids": list(battle.attack_ids),
        "armies": {
            str(aid): _serialize_army(army) for aid, army in battle.armies.items()
        },
        "critters": {
            str(cid): _serialize_critter(c) for cid, c in battle.critters.items()
        },
        "structures": {
            str(sid): _serialize_structure(s) for sid, s in battle.structures.items()
        },
        "pending_shots": [_serialize_shot(s) for s in battle.pending_shots],
        "critter_path": [_hex(coord) for coord in battle.critter_path],
        "elapsed_ms": battle.elapsed_ms,
        "is_finished": battle.is_finished,
        "defender_won": battle.defender_won,
        "observer_uids": sorted(battle.observer_uids),
        "attacker_gains": {
            str(uid): dict(gains) for uid, gains in battle.attacker_gains.items()
        },
        "defender_losses": dict(battle.defender_losses),
        "replay_key": battle.replay_key,
        "critters_spawned": battle.critters_spawned,
        "critters_killed": battle.critters_killed,
        "critters_reached": battle.critters_reached,
        "critters_reached_slots": battle.critters_reached_slots,
        "kills_era_xp_sum": battle.kills_era_xp_sum,
        "ruler_reached_goal": battle.ruler_reached_goal,
        "ruler_reached_uids": list(battle.ruler_reached_uids),
        "defender_gold_earned": battle.defender_gold_earned,
    }
