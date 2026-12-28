"""State load — restores game state from a YAML dump.

Reconstructs all empires, armies, structures, attacks, and battles
from a previously saved YAML state file.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import yaml

from gameserver.models.army import Army, CritterWave, SpyArmy
from gameserver.models.attack import Attack, AttackPhase
from gameserver.models.battle import BattleState
from gameserver.models.critter import Critter
from gameserver.models.empire import Empire, Ruler
from gameserver.models.hex import HexCoord
from gameserver.models.relic import FreeRelic, RelicState
from gameserver.models.shot import Shot
from gameserver.models.structure import Structure
from gameserver.persistence.state_save import DEFAULT_STATE_PATH

log = logging.getLogger(__name__)


# ===================================================================
# Result container
# ===================================================================

@dataclass
class RestoredState:
    """Container for all data restored from a YAML state file.

    Attributes:
        empires: Restored empires keyed by uid.
        attacks: Restored active attacks.
        battles: Restored active battles.
        meta: Metadata from the save file (version, save timestamp).
    """

    empires: dict[int, Empire] = field(default_factory=dict)
    attacks: list[Attack] = field(default_factory=list)
    battles: list[BattleState] = field(default_factory=list)
    meta: dict[str, Any] = field(default_factory=dict)
    end_criterion_activated: Optional[datetime] = None
    end_criterion_empire_uid: Optional[int] = None
    end_criterion_empire_name: str = ""
    season_number: int = 1
    season_title: str = ""
    this_season_start_date: str = ""
    next_season_start: str = ""
    next_season_title: str = ""
    game_frozen: bool = False
    season_snapshot_done: bool = False
    season_wipe_done: bool = False
    season_leadtime: Optional[float] = None  # None = use game.yaml default
    relics: RelicState = field(default_factory=RelicState)


# ===================================================================
# Public API
# ===================================================================


async def load_state(path: str = DEFAULT_STATE_PATH) -> Optional[RestoredState]:
    """Load game state from a YAML file.

    Returns None if the file does not exist.

    Args:
        path: Path to the YAML state file.

    Returns:
        A :class:`RestoredState` with all restored objects, or None.
    """
    state_file = Path(path)
    if not state_file.exists():
        if path != DEFAULT_STATE_PATH:
            log.error("No state file found at %s (path was explicitly provided)", path)
        else:
            log.info("No state file found at %s", path)
        return None

    try:
        raw = yaml.safe_load(state_file.read_text(encoding="utf-8"))
    except Exception:
        # yaml.safe_load raises YAMLError, but also OSError on read failure — catch both
        log.exception("Failed to parse state file %s", path)
        return None

    if not isinstance(raw, dict):
        log.warning("State file %s has unexpected format (not a dict)", path)
        return None

    result = RestoredState()
    result.meta = raw.get("meta", {})
    log.info("Restoring state from %s (saved at %s, version %s)",
             path, result.meta.get("saved_at", "?"), result.meta.get("version", "?"))

    # ---- Global state ----
    global_dict = raw.get("global", {})
    eca_raw = global_dict.get("end_criterion_activated")
    if eca_raw:
        try:
            dt = datetime.fromisoformat(str(eca_raw))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            result.end_criterion_activated = dt
        except (ValueError, TypeError):
            log.warning("Could not parse end_criterion_activated: %r", eca_raw)
    result.end_criterion_empire_uid = global_dict.get("end_criterion_empire_uid")
    result.end_criterion_empire_name = str(global_dict.get("end_criterion_empire_name") or "")
    result.season_number = int(global_dict.get("season_number") or 1)
    result.season_title = str(global_dict.get("season_title") or "")
    result.this_season_start_date = str(global_dict.get("this_season_start_date") or "")
    result.next_season_start = str(global_dict.get("next_season_start") or "")
    result.next_season_title = str(global_dict.get("next_season_title") or "")
    result.game_frozen = bool(global_dict.get("game_frozen") or global_dict.get("season_reset_triggered") or False)
    result.season_snapshot_done = bool(global_dict.get("season_snapshot_done") or False)
    result.season_wipe_done = bool(global_dict.get("season_wipe_done") or False)
    _lt = global_dict.get("season_leadtime")
    result.season_leadtime = float(_lt) if _lt is not None else None
    relics = global_dict.get("relics") or {}
    result.relics = RelicState(
        active=bool(relics.get("active", False)),
        free={iid: FreeRelic(**r) for iid, r in (relics.get("free") or {}).items()},
    )

    # ---- Empires ----
    for empire_dict in raw.get("empires", []):
        try:
            empire = _deserialize_empire(empire_dict)
            result.empires[empire.uid] = empire
        except Exception:
            # One corrupt empire must not prevent loading the rest
            log.exception("Failed to restore empire: %s", empire_dict.get("uid", "?"))

    # ---- Attacks ----
    for attack_dict in raw.get("attacks", []):
        try:
            result.attacks.append(_deserialize_attack(attack_dict))
        except Exception:
            # One corrupt attack must not prevent loading the rest
            log.exception("Failed to restore attack: %s", attack_dict.get("attack_id", "?"))

    # ---- Battles ----
    # TODO: BattleService.run_battle() is not yet implemented.
    #       Restored BattleState objects cannot be resumed yet.
    #       They are loaded for completeness but will not be active.
    battle_dicts = []  # Keep dicts for linking
    for battle_dict in raw.get("battles", []):
        try:
            battle = _deserialize_battle(battle_dict)
            result.battles.append(battle)
            battle_dicts.append((battle, battle_dict))
        except Exception:
            # One corrupt battle must not prevent loading the rest
            log.exception("Failed to restore battle: %s", battle_dict.get("bid", "?"))

    # ---- Link defender empires to battles ----
    for battle, battle_dict in battle_dicts:
        defender_uid = battle_dict.get("defender_uid")
        if defender_uid and defender_uid in result.empires:
            battle.defender = result.empires[defender_uid]

    log.info("Restored %d empires, %d attacks, %d battles",
             len(result.empires), len(result.attacks), len(result.battles))
    return result


# ===================================================================
# HexCoord helpers
# ===================================================================

def _to_hex(d: dict[str, int]) -> HexCoord:
    return HexCoord(q=d["q"], r=d["r"])


def _to_hex_list(items: list[dict[str, int]]) -> list[HexCoord]:
    return [_to_hex(h) for h in items]


def _to_hex_set(items: list[dict[str, int]]) -> set[HexCoord]:
    return {_to_hex(h) for h in items}


# ===================================================================
# Empire & sub-models
# ===================================================================

def _deserialize_empire(d: dict[str, Any]) -> Empire:
    structures: dict[int, Structure] = {}
    for sid_str, s_dict in d.get("structures", {}).items():
        sid = int(sid_str)
        structures[sid] = _deserialize_structure(s_dict)

    armies = [_deserialize_army(a) for a in d.get("armies", [])]
    spies = [_deserialize_spy_army(s) for s in d.get("spies", [])]

    bosses: dict[str, Critter] = {}
    for iid, c_dict in d.get("bosses", {}).items():
        bosses[iid] = _deserialize_critter(c_dict)

    return Empire(
        uid=d["uid"],
        name=d.get("name", ""),
        resources=dict(d.get("resources", {"gold": 0.0, "culture": 0.0, "life": 10.0})),
        buildings=dict(d.get("buildings", {})),
        build_queue=d.get("build_queue"),
        knowledge=dict(d.get("knowledge", {})),
        research_queue=d.get("research_queue"),
        citizens=dict(d.get("citizens", {"merchant": 0, "scientist": 0, "artist": 0})),
        effects=dict(d.get("effects", {})),
        item_upgrades={iid: dict(stats) for iid, stats in d.get("item_upgrades", {}).items()},
        artifacts=[e if isinstance(e, str) else e["iid"] for e in d.get("artifacts", [])],
        artifact_acquired_at={
            e["iid"]: str(e["acquired_at"])
            for e in d.get("artifacts", [])
            if isinstance(e, dict) and e.get("acquired_at")
        },
        trophies={},
        max_life=d.get("max_life", 10.0),
        rewarded_eras=list(d.get("rewarded_eras", [])),
        ai_heat=int(d.get("ai_heat", 0)),
        ai_heat_era=str(d.get("ai_heat_era", "")),
        structures=structures,
        armies=armies,
        spies=spies,
        bosses=bosses,
        hex_map=_deserialize_editor_hex_map(d.get("hex_map", [])),
        ruler=_deserialize_ruler(d.get("ruler", {})),
        is_bot=bool(d.get("is_bot", False)),
    )


def _deserialize_ruler(d: dict[str, Any]) -> Ruler:
    return Ruler(
        name=d.get("name", ""),
        type=d.get("type", ""),
        xp=float(d.get("xp", 0.0)),
        level=int(d.get("level", 1)),
        q=int(d.get("q", 0)),
        w=int(d.get("w", 0)),
        e=int(d.get("e", 0)),
        r=int(d.get("r", 0)),
        aura_choice=d.get("aura_choice", ""),
    )


def _deserialize_structure(d: dict[str, Any]) -> Structure:
    return Structure(
        sid=d["sid"],
        iid=d["iid"],
        position=_to_hex(d["position"]),
        damage=d["damage"],
        range=d["range"],
        reload_time_ms=d["reload_time_ms"],
        shot_speed=d["shot_speed"],
        shot_type=d.get("shot_type", "normal"),
        shot_sprite=d.get("shot_sprite", ""),
        shot_sprite_scale=d.get("shot_sprite_scale", 1.0),
        projectile_y_offset=d.get("projectile_y_offset", 0.0),
        shot=d.get("shot", ""),
        shot_scale=d.get("shot_scale", 1.0),
        shot_arc=d.get("shot_arc"),
        effects=dict(d.get("effects", {})),
    )


def _deserialize_critter(d: dict[str, Any]) -> Critter:
    return Critter(
        cid=d["cid"],
        iid=d["iid"],
        health=d["health"],
        max_health=d["max_health"],
        speed=d["speed"],
        armour=d["armour"],
        path=_to_hex_list(d.get("path", [])),
        path_progress=d.get("path_progress", 0.0),
        capture=dict(d.get("capture", {})),
        bonus=dict(d.get("bonus", {})),
        spawn_on_death=dict(d.get("spawn_on_death", {})),
        slow_remaining_ms=d.get("slow_remaining_ms", 0.0),
        slow_speed=d.get("slow_speed", 0.0),
        burn_remaining_ms=d.get("burn_remaining_ms", 0.0),
        burn_dps=d.get("burn_dps", 0.0),
        level=d.get("level", 1),
        xp=d.get("xp", 0.0),
        is_boss=d.get("is_boss", False),
        scale=float(d.get("scale", 1.0)),
        sprite_y_offset=float(d.get("sprite_y_offset", 0.0)),
        sprite_key=d.get("sprite_key", ""),
        value=d.get("value", 0.0),
        damage=d.get("damage", 1.0),
        slots=d.get("slots", 1),
        owner_uid=d.get("owner_uid", 0),
        reached_goal=d.get("reached_goal", False),
        is_ruler=d.get("is_ruler", False),
        aura_radius=d.get("aura_radius", 0.0),
        aura_effects=dict(d.get("aura_effects", {})),
    )


def _deserialize_critter_wave(d: dict[str, Any], preserve_runtime: bool = False) -> CritterWave:
    slots = d.get("slots", 0)
    num_spawned = d.get("num_critters_spawned", d.get("critters_spawned", 0))
    if not preserve_runtime:
        # Reset spawn count for empire armies — a completed wave from a past battle
        # must not prevent the army from being reused after a server restart.
        if num_spawned >= slots:
            num_spawned = 0
    return CritterWave(
        wave_id=d["wave_id"],
        iid=d.get("iid", "SLAVE"),
        slots=slots,
        max_era=d.get("max_era", 0),
        num_critters_spawned=num_spawned,
        next_critter_ms=d.get("next_critter_ms", 0.0) if preserve_runtime else 0.0,
        relic_iid=d.get("relic_iid", ""),
    )


def _deserialize_army(d: dict[str, Any], preserve_runtime: bool = False) -> Army:
    return Army(
        aid=d["aid"],
        uid=d["uid"],
        name=d.get("name", ""),
        waves=[_deserialize_critter_wave(w, preserve_runtime=preserve_runtime) for w in d.get("waves", [])],
        # Armies saved before the toggle existed keep the old behaviour
        siege_corruption_enabled=bool(d.get("siege_corruption_enabled", True)),
    )


def _deserialize_spy_army(d: dict[str, Any]) -> SpyArmy:
    return SpyArmy(
        aid=d["aid"],
        uid=d["uid"],
        options=dict(d.get("options", {})),
    )


def _deserialize_editor_hex_map(tiles_list: Any) -> dict[str, str]:
    """Convert editor hex_map from list format to dict format {"q,r": "type"}.
    
    Converts the persistent YAML list format back to the internal
    representation used by composer.js. Handles both list and dict formats
    for backwards compatibility.
    """
    result: dict[str, str] = {}
    
    if isinstance(tiles_list, list):
        # New format: list of tile dicts
        for tile in tiles_list:
            if isinstance(tile, dict) and "q" in tile and "r" in tile:
                key = f"{tile['q']},{tile['r']}"
                tile_type = tile.get("type", "empty")
                result[key] = tile_type
    elif isinstance(tiles_list, dict):
        # Old format: already a dict, keep as-is
        result = tiles_list
    
    return result


# ===================================================================
# Attack
# ===================================================================

def _deserialize_attack(d: dict[str, Any]) -> Attack:
    """Deserialize an attack."""
    return Attack(
        attack_id=d["attack_id"],
        attacker_uid=d["attacker_uid"],
        defender_uid=d["defender_uid"],
        army_aid=d["army_aid"],
        phase=AttackPhase({"travelling": "traveling"}.get(d.get("phase", "traveling"), d.get("phase", "traveling"))),
        eta_seconds=d.get("eta_seconds", 0.0),
        total_eta_seconds=d.get("total_eta_seconds", 60.0),  # default to 60s if not in save
        siege_remaining_seconds=d.get("siege_remaining_seconds", 0.0),
        total_siege_seconds=d.get("total_siege_seconds", 30.0),  # default to 30s if not in save
        is_spy=d.get("is_spy", False),
        army_name_override=d.get("army_name_override", ""),
    )


# ===================================================================
# Battle
# ===================================================================

def _deserialize_shot(d: dict[str, Any]) -> Shot:
    from gameserver.models.hex import HexCoord
    origin = None
    if d.get("origin"):
        origin = HexCoord(int(d["origin"].get("q", 0)), int(d["origin"].get("r", 0)))
    
    return Shot(
        damage=d["damage"],
        target_cid=d["target_cid"],
        source_sid=d["source_sid"],
        effects=dict(d.get("effects", {})),
        flight_remaining_ms=d.get("flight_remaining_ms", 0.0),
        origin=origin,
    )


def _deserialize_battle(d: dict[str, Any]) -> BattleState:
    """Deserialize a battle with full runtime state for resumption."""
    critters: dict[int, Critter] = {}
    for cid_str, c_dict in d.get("critters", {}).items():
        critters[int(cid_str)] = _deserialize_critter(c_dict)

    structures: dict[int, Structure] = {}
    for sid_str, s_dict in d.get("structures", {}).items():
        structures[int(sid_str)] = _deserialize_structure(s_dict)

    pending_shots = [_deserialize_shot(s) for s in d.get("pending_shots", [])]

    attacker_gains: dict[int, dict[str, float]] = {}
    for uid_str, gains in d.get("attacker_gains", {}).items():
        attacker_gains[int(uid_str)] = dict(gains)

    critter_path = []
    if "critter_path" in d:
        from gameserver.models.hex import HexCoord
        critter_path = [HexCoord(int(c.get("q", 0)), int(c.get("r", 0)))
                        for c in d.get("critter_path", [])]

    attacker_uids = [int(u) for u in d.get("attacker_uids", [])]
    attack_ids_raw = d.get("attack_ids", [])
    if not attack_ids_raw and d.get("attack_id") is not None:
        attack_ids_raw = [d["attack_id"]]
    attack_ids = [int(a) for a in attack_ids_raw]

    armies: dict[int, Any] = {}
    for aid_str, army_dict in d.get("armies", {}).items():
        army = _deserialize_army(army_dict, preserve_runtime=True)
        armies[int(aid_str)] = army

    # Restore critter paths from the shared critter_path list
    for critter in critters.values():
        critter.path = critter_path

    battle = BattleState(
        bid=d["bid"],
        defender=None,  # resolved by caller
        attacker_uids=attacker_uids,
        attack_ids=attack_ids,
        armies=armies,
        critters=critters,
        structures=structures,
        pending_shots=pending_shots,
        critter_path=critter_path,
        elapsed_ms=d.get("elapsed_ms", 0.0),
        is_finished=d.get("is_finished", False),
        defender_won=d.get("defender_won"),
        observer_uids=set(d.get("observer_uids", [])),
        attacker_gains=attacker_gains,
        defender_losses=dict(d.get("defender_losses", {})),
    )
    battle.replay_key = d.get("replay_key", "")
    battle.critters_spawned = d.get("critters_spawned", 0)
    battle.critters_killed = d.get("critters_killed", 0)
    battle.critters_reached = d.get("critters_reached", 0)
    battle.critters_reached_slots = d.get("critters_reached_slots", 0)
    battle.kills_era_xp_sum = d.get("kills_era_xp_sum", 0.0)
    battle.ruler_reached_goal = d.get("ruler_reached_goal", False)
    battle.ruler_reached_uids = list(d.get("ruler_reached_uids", []))
    battle.defender_gold_earned = d.get("defender_gold_earned", 0.0)
    return battle
