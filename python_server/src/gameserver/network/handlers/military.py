"""Military handlers — Strangler Fig domain module.

Contains armies, attacks, waves, siege, and spy handlers.
"""
from __future__ import annotations

from gameserver.models.tile_types import NON_TOWER_TILE_TYPES

import html
import logging
from typing import Any, Optional

from gameserver.engine.critter_stats import upgraded_critter_stats
from gameserver.models.messages import GameMessage

log = logging.getLogger(__name__)


def _svc() -> Any:
    from gameserver.network.handlers._core import _svc as _core_svc
    return _core_svc()


def _active_battles() -> Any:
    from gameserver.network.handlers._core import _active_battles
    return _active_battles


async def handle_military_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``military_request`` — return armies and attack status.

    Can query own armies or another empire's armies (for debug/testing).
    Use ``uid`` parameter to specify a different empire, or defaults to sender_uid.
    """
    svc = _svc()
    # Allow override via message.uid for debug/test access
    target_uid = sender_uid if sender_uid > 0 else getattr(message, "uid", 0) or 0
    empire = svc.empire_service.get(target_uid)
    if empire is None:
        return {
            "type": "military_response",
            "error": f"No empire found for uid {target_uid}",
        }

    armies = []
    for army in empire.armies:
        # Build waves list with details
        waves = []
        for wave in army.waves:
            waves.append({
                "wave_id": wave.wave_id,
                "iid": wave.iid,
                "slots": wave.slots,
                "max_era": wave.max_era,
                "next_slot_price": round(svc.empire_service.critter_slot_price_for(empire, wave.slots + 1), 2),
                "next_era_price": round(svc.empire_service.wave_era_price_for(empire, wave.max_era + 1), 2),
            })

        army_wave_count = len(army.waves)
        try:
            from gameserver.network.handlers.battle_task import _army_steal_multiplier as _asm
            from gameserver.util.eras import ERA_ORDER as _ERA_ORDER
            era_key = svc.empire_service.get_current_era(empire)
            era_idx = _ERA_ORDER.index(era_key) if era_key in _ERA_ORDER else 0
            items_by_iid = svc.upgrade_provider.items if svc.upgrade_provider else {}
            steal_mult = round(_asm(army, era_idx, items_by_iid, svc.game_config), 4)
        except Exception:
            steal_mult = 1.0
        armies.append({
            "aid": army.aid,
            "name": army.name,
            "waves": waves,
            "next_wave_price": round(svc.empire_service.wave_price_for(empire, army_wave_count + 1), 2),
            "steal_multiplier": steal_mult,
            "siege_corruption_enabled": army.siege_corruption_enabled,
        })

    # Get available critters based on completed research AND buildings
    completed: set[str] = set()
    for iid, remaining in empire.buildings.items():
        if remaining <= 0:
            completed.add(iid)
    for iid, remaining in empire.knowledge.items():
        if remaining <= 0:
            completed.add(iid)

    _item_era_index = svc.empire_service._item_era_index

    cu = svc.game_config.critter_upgrades if svc.game_config else None
    available_critters = []
    for critter in svc.upgrade_provider.available_critters(completed):
        levels = empire.item_upgrades.get(critter.iid, {})
        upgraded = upgraded_critter_stats(cu, levels, critter.health, critter.speed, critter.armour)
        available_critters.append({
            "iid": critter.iid,
            "name": critter.name,
            "description": critter.description,
            "era_index": _item_era_index.get(critter.iid, 0),
            "slots": critter.slots,
            "health": critter.health,
            "armour": critter.armour,
            "speed": critter.speed,
            # Stats after the empire's workshop upgrades, and the summed upgrade levels
            "effective": {
                "health": round(upgraded.health, 4),
                "speed": round(upgraded.speed, 4),
                "armour": round(upgraded.armour, 4),
            },
            "upgrade_level": sum(levels.values()),
            "time_between_ms": critter.time_between_ms,
            "is_boss": critter.is_boss,
            "animation": critter.animation,
            "sprite": critter.sprite,
            "spawn_on_death": dict(critter.spawn_on_death or {}),
        })

    # Sprite lookup for all critters (including locked) so the frontend
    # can render sprites for critters already placed in waves.
    from gameserver.models.items import ItemType as _ItemType2
    critter_sprites = {
        c.iid: {"sprite": c.sprite, "animation": c.animation}
        for c in svc.upgrade_provider.get_by_type(_ItemType2.CRITTER)
    } if svc.upgrade_provider else {}

    # Ongoing attacks
    _uid_to_username: dict[int, str] = {}
    if svc.database is not None:
        for _urow in await svc.database.list_users():
            _uid_to_username[_urow["uid"]] = _urow["username"]

    def _attack_dto(a: Any) -> dict[str, Any]:
        if a.army_name_override:
            _army_name = a.army_name_override
        else:
            _att_emp = svc.empire_service.get(a.attacker_uid)
            _army_name = ""
            if _att_emp:
                for _arm in _att_emp.armies:
                    if _arm.aid == a.army_aid:
                        _army_name = _arm.name
                        break
        battle = _active_battles().get(a.defender_uid)
        battle_elapsed = round(battle.elapsed_ms / 1000.0, 1) if battle else 0.0
        return {
            "attack_id": a.attack_id,
            "attacker_uid": a.attacker_uid,
            "defender_uid": a.defender_uid,
            "army_aid": a.army_aid,
            "army_name": _army_name,
            "attacker_username": _uid_to_username.get(a.attacker_uid, ""),
            "phase": a.phase.value,
            "eta_seconds": round(a.eta_seconds, 1),
            "total_eta_seconds": round(a.total_eta_seconds, 1),
            "siege_remaining_seconds": round(a.siege_remaining_seconds, 1),
            "total_siege_seconds": round(a.total_siege_seconds, 1),
            "is_spy": a.is_spy,
            "battle_elapsed_seconds": battle_elapsed,
        }

    incoming = [_attack_dto(a) for a in svc.attack_service.get_incoming(target_uid)]
    outgoing = [_attack_dto(a) for a in svc.attack_service.get_outgoing(target_uid)]

    return {
        "type": "military_response",
        "armies": armies,
        "attacks_incoming": incoming,
        "attacks_outgoing": outgoing,
        "available_critters": available_critters,
        "critter_sprites": critter_sprites,
    }


async def handle_new_army(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``new_army`` — create a new army.

    Creates a new Army with no waves and adds it to the empire.
    """
    from gameserver.models.army import Army

    svc = _svc()
    name = getattr(message, "name", "").strip()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning("new_army failed: no empire found for uid=%d", target_uid)
        return {
            "type": "new_army_response",
            "success": False,
            "error": "No empire found",
        }

    if not name:
        log.info("new_army failed uid=%d: name is empty", target_uid)
        return {
            "type": "new_army_response",
            "success": False,
            "error": "Army name cannot be empty",
        }

    if len(name) > 120:
        return {"type": "new_army_response", "success": False, "error": "Army name must not exceed 120 characters"}

    name = html.escape(name)

    # Calculate cost based on number of existing armies
    army_count = len(empire.armies)
    army_price = svc.empire_service._army_price(army_count + 1)

    # Check if player has enough gold
    current_gold = empire.resources.get('gold', 0.0)
    if current_gold < army_price:
        return {
            "type": "new_army_response",
            "success": False,
            "error": f"Not enough gold (need {army_price:.1f}, have {current_gold:.1f})",
        }

    # Deduct gold
    empire.resources['gold'] -= army_price
    svc.telemetry.spend(target_uid, "army", army_price)

    # Get globally unique army ID
    new_aid = svc.empire_service.next_army_id()

    # Create new army with no waves
    new_army = Army(
        aid=new_aid,
        uid=target_uid,
        name=name,
        waves=[],
    )

    # Add to empire
    empire.armies.append(new_army)

    log.info("new_army success uid=%d aid=%d name=%s for %.1f gold", target_uid, new_aid, name, army_price)
    return {
        "type": "new_army_response",
        "success": True,
        "aid": new_aid,
        "name": name,
        "cost": round(army_price, 2),
    }


async def handle_new_attack(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``new_attack_request`` — launch an attack.

    Resolves the defender by ``target_uid`` (direct UID) or
    ``opponent_name`` (empire name lookup, legacy).  Validates army,
    deducts no gold yet, and creates the Attack via AttackService.
    """
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender

    # Resolve defender: prefer target_uid, fall back to opponent_name for legacy
    defender_uid_raw = getattr(message, "target_uid", 0) or 0
    opponent_name = getattr(message, "opponent_name", "") or ""
    army_aid = getattr(message, "army_aid", 0) or 0

    log.debug("[new_attack] uid=%d target_uid=%r opponent_name=%r army_aid=%r",
              target_uid, defender_uid_raw, opponent_name, army_aid)

    if defender_uid_raw:
        defender_uid = defender_uid_raw
    elif opponent_name.strip():
        defender = svc.empire_service.find_by_name(opponent_name.strip())
        if defender is None:
            available_empires = [e.name for e in svc.empire_service.all_empires.values()]
            log.warning("[new_attack] FAIL uid=%d: empire %r not found (available: %s)",
                     target_uid, opponent_name, available_empires)
            return {
                "type": "attack_response",
                "success": False,
                "error": f"Empire '{opponent_name.strip()}' not found",
                "_debug": f"Available empires: {available_empires}",
            }
        defender_uid = defender.uid
    else:
        log.warning("[new_attack] FAIL uid=%d: No target (target_uid=%d, opponent_name=%r, army_aid=%d)",
                    target_uid, defender_uid_raw, opponent_name, army_aid)
        return {
            "type": "attack_response",
            "success": False,
            "error": "No target specified (provide target_uid or opponent_name)",
            "_debug": f"Input: target_uid={defender_uid_raw}, opponent_name={opponent_name!r}, army_aid={army_aid}",
        }

    # Alliance check: mutually-allied empires cannot attack each other
    if svc.database is not None:
        declared_to, declared_by = await svc.database.get_alliance_declarations_for(target_uid)
        if defender_uid in declared_to and defender_uid in declared_by:
            return {
                "type": "attack_response",
                "success": False,
                "error": "Cannot attack an allied empire",
            }

    # Era check: attacker cannot attack a defender in a lower era
    from gameserver.util.eras import ERA_ORDER, ERA_LABELS_EN
    attacker_empire = svc.empire_service.get(target_uid)
    defender_empire = svc.empire_service.get(defender_uid)
    if attacker_empire is not None and defender_empire is not None:
        attacker_era = svc.empire_service.get_current_era(attacker_empire)
        defender_era = svc.empire_service.get_current_era(defender_empire)
        attacker_era_idx = ERA_ORDER.index(attacker_era) if attacker_era in ERA_ORDER else 0
        defender_era_idx = ERA_ORDER.index(defender_era) if defender_era in ERA_ORDER else 0
        if defender_era_idx < attacker_era_idx - 1:
            min_era_key = ERA_ORDER[attacker_era_idx - 1]
            min_era_label = ERA_LABELS_EN.get(min_era_key, min_era_key)
            return {
                "type": "attack_response",
                "success": False,
                "error": f"Enemy Empire must be min {min_era_label}",
            }

    result = svc.attack_service.start_attack(
        attacker_uid=target_uid,
        defender_uid=defender_uid,
        army_aid=army_aid,
        empire_service=svc.empire_service,
    )

    if isinstance(result, str):
        log.warning("[new_attack] FAIL uid=%d: %s", target_uid, result)
        return {
            "type": "attack_response",
            "success": False,
            "error": result,
            "_debug": f"start_attack validation failed (attacker={target_uid}, defender={defender_uid}, army={army_aid})",
        }

    # result is an Attack object
    launched = next((a for a in attacker_empire.armies if a.aid == army_aid), None) if attacker_empire else None
    svc.telemetry.attack_launched(target_uid, defender_uid, launched)
    log.info("[new_attack] SUCCESS uid=%d → defender=%d army=%d attack_id=%d ETA=%.1fs total=%.1fs",
             target_uid, defender_uid, army_aid, result.attack_id, result.eta_seconds, result.total_eta_seconds)
    return {
        "type": "attack_response",
        "success": True,
        "attack_id": result.attack_id,
        "defender_uid": defender_uid,
        "attacker_uid": target_uid,
        "army_aid": army_aid,
        "eta_seconds": round(result.eta_seconds, 1),
        "total_eta_seconds": round(result.total_eta_seconds, 1),
        "total_siege_seconds": round(result.total_siege_seconds, 1),
        "_debug": f"Attack {result.attack_id} created: {target_uid}→{defender_uid} (army {army_aid}, phase={result.phase.value})",
    }


def _build_spy_report(defender: Any, svc: Any, attacker: Any = None) -> tuple[str, dict[str, Any]]:
    """Build a spy intelligence report for the attacker.

    Always includes tower placement and era distribution.
    Workshop tech (structures/critters upgrades) is included only when the
    attacker has spy_workshop > 0.
    """
    from gameserver.util.eras import ERA_ORDER, ERA_LABELS_EN
    from gameserver.models.items import ItemType

    era_key = svc.empire_service.get_current_era(defender)
    era_idx = ERA_ORDER.index(era_key) if era_key in ERA_ORDER else 0
    era_label = ERA_LABELS_EN.get(era_key, era_key)

    items = svc.upgrade_provider.items if svc.upgrade_provider else {}
    upgrades = defender.item_upgrades

    structures = []
    critters = []
    for iid, item in items.items():
        lvls = upgrades.get(iid, {})
        has_upgrades = any(v > 0 for v in lvls.values()) if lvls else False
        if not has_upgrades:
            continue
        if item.item_type == ItemType.STRUCTURE:
            structures.append((item.name, lvls))
        elif item.item_type == ItemType.CRITTER:
            critters.append((item.name, lvls))

    def _fmt_upgrades(lvls: dict[str, Any]) -> str:
        if not lvls:
            return "(no upgrades)"
        abbrev = {"damage": "dmg", "range": "rng", "reload": "rld",
                  "effect_duration": "eff_dur", "effect_value": "eff_val",
                  "health": "hp", "speed": "spd", "armour": "arm"}
        parts = [f"{abbrev.get(k, k)}+{v}" for k, v in lvls.items() if v > 0]
        return " ".join(parts) if parts else "(no upgrades)"

    # Placed towers from the defender's hex map
    _hex_map: dict[str, Any] = defender.hex_map or {}
    str_map: dict[str, str] = {k: (v if isinstance(v, str) else v.get("type", "empty"))
                                for k, v in _hex_map.items()}
    placed_towers = [
        {"type": tile_type}
        for tile_type in str_map.values()
        if tile_type not in NON_TOWER_TILE_TYPES
    ]

    # Path length
    path_length: int | None = None
    try:
        from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
        _path = find_path_from_spawn_to_castle(str_map)
        path_length = len(_path) - 1 if _path and len(_path) > 1 else None
    except Exception:
        pass

    # Tower era labels come from the items' era field (structures.yaml)
    def _tower_era_label(tile_type: str) -> str:
        item = items.get(tile_type)
        return ERA_LABELS_EN.get(item.era, "?") if item is not None else "?"

    _era_order_stat = [ERA_LABELS_EN[k] for k in ERA_ORDER]
    by_era: dict[str, int] = {}
    for t in placed_towers:
        era_name = _tower_era_label(t["type"])
        by_era[era_name] = by_era.get(era_name, 0) + 1
    bar_width = 16
    max_count = max(by_era.values(), default=1)
    era_bar_lines = []
    for era_name in _era_order_stat:
        cnt = by_era.get(era_name)
        if not cnt:
            continue
        filled = round((cnt / max_count) * bar_width)
        bar = "█" * filled + "░" * (bar_width - filled)
        pct = round((cnt / len(placed_towers)) * 100)
        era_bar_lines.append(f"  {era_name:<11} {bar} {cnt:2}× {pct:3}%")

    has_workshop_intel = attacker is not None and attacker.get_effect("spy_workshop", 0.0) > 0
    has_artifact_intel = attacker is not None and attacker.get_effect("spy_artifacts", 0.0) > 0
    has_ruler_intel = attacker is not None and attacker.get_effect("spy_ruler", 0.0) > 0
    has_queue_intel = attacker is not None and attacker.get_effect("spy_queues", 0.0) > 0

    ruler_info: dict[str, Any] | None = None
    if defender.ruler and defender.ruler.type:
        ruler_def = (svc.empire_service._rulers or {}).get(defender.ruler.type, {})
        ruler_info = {
            "name": ruler_def.get("name", defender.ruler.name or defender.ruler.type),
            "level": defender.ruler.level,
        }

    lines = [
        f"🕵 Spy report on {defender.name}",
        "🛡 Defense Intelligence",
        "─" * 32,
        f"  Path length: {path_length if path_length is not None else '?'} tiles",
        f"  Towers placed: {len(placed_towers)}",
    ]
    lines.extend(era_bar_lines)

    if has_workshop_intel:
        lines += [
            "─" * 32,
            "🔬 Workshop Intelligence",
            "─── Towers (upgraded) ───",
        ]
        for name, lvls in sorted(structures):
            lines.append(f"  🗼 {name:<20} {_fmt_upgrades(lvls)}")
        if not structures:
            lines.append("  (none)")
        lines.append("─── Units (upgraded) ───")
        for name, lvls in sorted(critters):
            lines.append(f"  ⚔ {name:<20} {_fmt_upgrades(lvls)}")
        if not critters:
            lines.append("  (none)")

    # Artifacts — requires spy_artifacts effect
    artifact_list: list[dict[str, Any]] = []
    if has_artifact_intel:
        import datetime as _dt
        artifact_iids: list[str] = defender.artifacts or []
        _retention = float(defender.get_effect("artifact_retention_time", 0.0))
        _now = _dt.datetime.now(_dt.timezone.utc)
        def _is_protected(iid: str) -> bool:
            if _retention <= 0:
                return False
            acq_str = defender.artifact_acquired_at.get(iid, "")
            if not acq_str:
                return False
            try:
                age = (_now - _dt.datetime.fromisoformat(acq_str)).total_seconds()
                return age < _retention
            except Exception:
                return False
        artifact_list = [{"name": items[iid].name if iid in items else iid, "protected": _is_protected(iid)} for iid in artifact_iids]

        lines.append("─" * 32)
        lines.append("⚜ Artifacts")
        if artifact_list:
            for a in artifact_list:
                prot = " 🔒" if a["protected"] else ""
                lines.append(f"  ⚜ {a['name']}{prot}")
        else:
            lines.append("  (none)")

    # Ruler — requires spy_ruler effect
    if has_ruler_intel:
        lines.append("─" * 32)
        lines.append("👑 Ruler")
        if ruler_info:
            lines.append(f"  👑 {ruler_info['name']}  Lv {ruler_info['level']}")
        else:
            lines.append("  (none)")

    # Current build / research queue — requires spy_queues effect
    queue_info: dict[str, Any] | None = None
    if has_queue_intel:
        def _item_name(iid: str | None) -> str | None:
            if not iid:
                return None
            return items[iid].name if iid in items else iid
        queue_info = {
            "building": _item_name(defender.build_queue),
            "research": _item_name(defender.research_queue),
        }
        lines.append("─" * 32)
        lines.append("🏗 Production")
        lines.append(f"  🏗 Building: {queue_info['building'] or '(idle)'}")
        lines.append(f"  🔬 Researching: {queue_info['research'] or '(idle)'}")

    lines.append("─" * 32)

    text = "\n".join(lines)

    data: dict[str, Any] = {
        "era": era_label,
        "era_idx": era_idx,
        "placed_towers": placed_towers,
        "path_length": path_length,
    }
    if has_artifact_intel:
        data["artifacts"] = artifact_list
    if has_ruler_intel:
        data["ruler"] = ruler_info
    if has_queue_intel:
        data["queues"] = queue_info
    if has_workshop_intel:
        data["structures"] = [{"name": n, "upgrades": lvl} for n, lvl in sorted(structures)]
        data["critters"] = [{"name": n, "upgrades": lvl} for n, lvl in sorted(critters)]
    return text, data


async def handle_spy_attack(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle a spy attack request.

    Sends the attacker's first army as a fake attack. The defender sees it
    arrive but it resolves immediately (no battle). The attacker gets a
    workshop intelligence report.
    """
    svc = _svc()
    attacker_uid = sender_uid if sender_uid > 0 else message.sender

    defender_uid_raw = getattr(message, "target_uid", 0) or 0
    opponent_name = getattr(message, "opponent_name", "") or ""

    if defender_uid_raw:
        defender_uid = defender_uid_raw
    elif opponent_name.strip():
        defender = svc.empire_service.find_by_name(opponent_name.strip())
        if defender is None:
            return {"type": "spy_attack_response", "success": False,
                    "error": f"Empire '{opponent_name.strip()}' not found"}
        defender_uid = defender.uid
    else:
        return {"type": "spy_attack_response", "success": False,
                "error": "No target specified"}

    if attacker_uid == defender_uid:
        return {"type": "spy_attack_response", "success": False,
                "error": "Cannot spy on yourself"}

    att_empire = svc.empire_service.get(attacker_uid)
    if att_empire is None:
        return {"type": "spy_attack_response", "success": False, "error": "No empire found"}

    if not att_empire.armies:
        return {"type": "spy_attack_response", "success": False,
                "error": "You need at least one army to send a spy"}

    max_spy = svc.game_config.max_spy_armies if svc.game_config else 1
    active_spy_count = sum(
        1 for a in svc.attack_service.get_outgoing(attacker_uid) if a.is_spy
    )
    if active_spy_count >= max_spy:
        return {"type": "spy_attack_response", "success": False,
                "error": f"Spy already dispatched (max {max_spy} active)"}

    # Use first army (lowest aid)
    first_army = min(att_empire.armies, key=lambda a: a.aid)
    if not first_army.waves:
        return {"type": "spy_attack_response", "success": False,
                "error": "First army has no waves"}

    result = svc.attack_service.start_attack(
        attacker_uid=attacker_uid,
        defender_uid=defender_uid,
        army_aid=first_army.aid,
        empire_service=svc.empire_service,
        is_spy=True,
        spy_army_name=first_army.name,
    )

    if isinstance(result, str):
        return {"type": "spy_attack_response", "success": False, "error": result}

    # Compute fake wave info from first wave of the disguised army for the defender's preview
    _fw = first_army.waves[0]
    _item = svc.upgrade_provider.items.get(_fw.iid) if svc.upgrade_provider else None
    _slot_cost = max(0.1, float(getattr(_item, "slots", 1.0) or 1.0)) if _item else 1.0
    result.fake_wave_info = {
        "wave_index": 1,
        "total_waves": len(first_army.waves),
        "iid": _fw.iid,
        "critter_name": _item.name if _item else _fw.iid,
        "critter_count": max(1, round(float(_fw.slots) / _slot_cost)),
        "eta_ms": 0,
    }

    svc.telemetry.attack_launched(attacker_uid, defender_uid, first_army, spy=True)
    log.info("[spy_attack] uid=%d → defender=%d army=%d attack_id=%d ETA=%.1fs",
             attacker_uid, defender_uid, first_army.aid, result.attack_id, result.eta_seconds)
    if svc.database is not None:
        import asyncio as _asyncio
        _asyncio.ensure_future(svc.database.record_empire_stat(attacker_uid, spies_sent=1))
    return {
        "type": "spy_attack_response",
        "success": True,
        "attack_id": result.attack_id,
        "defender_uid": defender_uid,
        "army_aid": first_army.aid,
        "eta_seconds": round(result.eta_seconds, 1),
    }


async def handle_change_army(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``change_army`` — rename an army.

    Updates the name of an existing army owned by the sender.
    """
    svc = _svc()
    aid = getattr(message, "aid", 0)
    name = getattr(message, "name", "").strip()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning("change_army failed: no empire found for uid=%d", target_uid)
        return {
            "type": "change_army_response",
            "success": False,
            "error": "No empire found",
        }

    # Find the army by aid
    army = None
    for a in empire.armies:
        if a.aid == aid:
            army = a
            break

    if army is None:
        log.warning("change_army failed uid=%d: army aid=%d not found", target_uid, aid)
        return {
            "type": "change_army_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    if not name:
        log.info("change_army failed uid=%d aid=%d: name is empty", target_uid, aid)
        return {
            "type": "change_army_response",
            "success": False,
            "error": "Army name cannot be empty",
        }

    if len(name) > 120:
        return {"type": "change_army_response", "success": False, "error": "Army name must not exceed 120 characters"}

    name = html.escape(name)

    # Update the name
    old_name = army.name
    army.name = name

    log.info("change_army success uid=%d aid=%d: '%s' → '%s'", target_uid, aid, old_name, name)
    return {
        "type": "change_army_response",
        "success": True,
        "aid": aid,
        "name": name,
    }


async def handle_set_army_siege_corruption(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``set_army_siege_corruption`` — toggle siege corruption per army.

    While disabled, attacks launched with this army serve the full siege: the
    owner's `enemy_siege_time_modifier` is left out of the siege length (see
    AttackService._calculate_siege_duration). The flag is read when the siege
    starts, so toggling it still counts for an army already on its way.
    """
    svc = _svc()
    aid = getattr(message, "aid", 0)
    enabled = bool(getattr(message, "enabled", True))
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning("set_army_siege_corruption failed: no empire for uid=%d", target_uid)
        return {
            "type": "set_army_siege_corruption_response",
            "success": False,
            "error": "No empire found",
        }

    army = next((a for a in empire.armies if a.aid == aid), None)
    if army is None:
        log.warning("set_army_siege_corruption failed uid=%d: army aid=%d not found", target_uid, aid)
        return {
            "type": "set_army_siege_corruption_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    army.siege_corruption_enabled = enabled
    log.info(
        "set_army_siege_corruption uid=%d aid=%d → %s", target_uid, aid, "on" if enabled else "off"
    )
    return {
        "type": "set_army_siege_corruption_response",
        "success": True,
        "aid": aid,
        "siege_corruption_enabled": enabled,
    }


async def handle_new_wave(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``new_wave`` — add a critter wave to an army.

    Creates a new wave with SLAVE critters (5 slots).
    The server always decides the critter type.
    """
    from gameserver.models.army import CritterWave

    svc = _svc()
    aid = getattr(message, "aid", 0)
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning("new_wave failed: no empire found for uid=%d", target_uid)
        return {
            "type": "new_wave_response",
            "success": False,
            "error": "No empire found",
        }

    # Find the army by aid
    army = None
    for a in empire.armies:
        if a.aid == aid:
            army = a
            break

    if army is None:
        log.warning("new_wave failed uid=%d: army aid=%d not found", target_uid, aid)
        return {
            "type": "new_wave_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    # Create new wave with iid and slots (no concrete critters)
    import gameserver.network.handlers._core as _core_mod
    new_wave = CritterWave(
        wave_id=_core_mod._next_wid,
        iid="SLAVE",
        slots=1,
    )
    _core_mod._next_wid += 1

    # Add to army
    army.waves.append(new_wave)

    log.info("new_wave success uid=%d aid=%d wave_id=%d with 1 SLAVE slot", target_uid, aid, new_wave.wave_id)
    return {
        "type": "new_wave_response",
        "success": True,
        "aid": aid,
        "wave_id": new_wave.wave_id,
        "critter_iid": new_wave.iid,
        "slots": new_wave.slots,
        "wave_count": len(army.waves),
    }


async def handle_reorder_waves(
    aid: int, wave_ids: list[int], sender_uid: int,
) -> dict[str, Any]:
    """Reorder waves within an army.

    Validates that wave_ids is a permutation of the army's current wave IDs,
    then applies the new order in-place.
    """
    svc = _svc()
    empire = svc.empire_service.get(sender_uid)
    if empire is None:
        return {"success": False, "error": "No empire found"}

    army = next((a for a in empire.armies if a.aid == aid), None)
    if army is None:
        return {"success": False, "error": f"Army {aid} not found"}

    if svc.attack_service and svc.attack_service.is_army_in_battle(aid):
        return {"success": False, "error": "Cannot modify army while it is in battle"}

    current_ids = sorted(w.wave_id for w in army.waves)
    if len(wave_ids) != len(set(wave_ids)):
        return {"success": False, "error": "wave_ids contains duplicates"}
    if sorted(wave_ids) != current_ids:
        return {"success": False, "error": "wave_ids must be a permutation of existing wave IDs"}

    wave_map = {w.wave_id: w for w in army.waves}
    army.waves = [wave_map[wid] for wid in wave_ids]
    return {"success": True}


async def handle_change_wave(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``change_wave`` — modify critter type or count in an existing wave.

    Supports changing:
    - critter_iid: replace critter type in the wave
    - slots: number of critter slots in the wave

    The wave contains only metadata (iid, slots), not concrete critters.
    """
    svc = _svc()
    aid = getattr(message, "aid", 0)
    wave_number = getattr(message, "wave_number", 0)
    critter_iid = getattr(message, "critter_iid", "").strip()
    slots = getattr(message, "slots", None)
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        log.warning("change_wave failed: no empire found for uid=%d", target_uid)
        return {
            "type": "change_wave_response",
            "success": False,
            "error": "No empire found",
        }

    # Find the army by aid
    army = None
    for a in empire.armies:
        if a.aid == aid:
            army = a
            break

    if army is None:
        log.warning("change_wave failed uid=%d: army aid=%d not found", target_uid, aid)
        return {
            "type": "change_wave_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    if svc.attack_service and svc.attack_service.is_army_in_battle(aid):
        return {"type": "change_wave_response", "success": False, "error": "Cannot modify army while it is in battle"}

    # Find the wave by wave_number (0-indexed)
    if wave_number < 0 or wave_number >= len(army.waves):
        log.warning("change_wave failed uid=%d aid=%d: wave_number=%d out of range",
                    target_uid, aid, wave_number)
        return {
            "type": "change_wave_response",
            "success": False,
            "error": f"Wave {wave_number} not found",
        }

    wave = army.waves[wave_number]

    # Change critter type if provided
    if critter_iid:
        # Validate critter era against wave's max_era using requirement-based lookup
        if svc.upgrade_provider and svc.empire_service:
            from gameserver.util.eras import ERA_ORDER as _ERA_ORDER2
            _req_era: dict[str, int] = {}
            if svc.empire_service._knowledge_era_groups:
                for era_key, iids in svc.empire_service._knowledge_era_groups.items():
                    idx = _ERA_ORDER2.index(era_key) if era_key in _ERA_ORDER2 else 0
                    for iid in iids:
                        _req_era[iid] = idx
            critter_item = svc.upgrade_provider.items.get(critter_iid)
            if critter_item and critter_item.requirements:
                critter_era_idx = max((_req_era.get(r, 0) for r in critter_item.requirements), default=0)
                if critter_era_idx > wave.max_era:
                    return {
                        "type": "change_wave_response",
                        "success": False,
                        "error": f"Critter era (index {critter_era_idx}) exceeds wave max era (index {wave.max_era})",
                    }
            if critter_item and critter_item.is_boss:
                for w in army.waves:
                    if w.iid == critter_iid and w.wave_id != wave.wave_id:
                        return {
                            "type": "change_wave_response",
                            "success": False,
                            "error": f"Boss {critter_iid} is already assigned to another wave in this army",
                        }
        wave.iid = critter_iid
        log.info("change_wave: updated wave %d critter type to %s", wave_number, critter_iid)

    # Update slots if provided
    if slots is not None and slots > 0:
        old_slots = wave.slots
        wave.slots = slots
        log.info("change_wave: updated wave %d slots from %d to %d", wave_number, old_slots, slots)

    log.info("change_wave success uid=%d aid=%d wave=%d critter_iid=%s slots=%d",
             target_uid, aid, wave_number, wave.iid, wave.slots)
    return {
        "type": "change_wave_response",
        "success": True,
        "aid": aid,
        "wave_number": wave_number,
        "critter_iid": wave.iid,
        "slots": wave.slots,
    }


async def handle_set_ruler_wave(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``set_ruler_wave`` — assign or remove the ruler from a wave.

    Parameters:
        aid: Army ID
        wave_number: 0-indexed wave position
        ruler_iid: Ruler type to assign (e.g. "MAJA"), or "" to remove

    The ruler is stored as wave.iid — the backend recognises it as a ruler wave
    because the iid matches a key in the rulers config dict.
    Slots are not modified; the ruler spawns once because its slot cost (999)
    exceeds the wave slots on the first-critter-always rule.
    """
    svc = _svc()
    aid = getattr(message, "aid", 0)
    wave_number = getattr(message, "wave_number", 0)
    ruler_iid = getattr(message, "ruler_iid", "").strip()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {"type": "set_ruler_wave_response", "success": False, "error": "No empire found"}

    rulers = svc.empire_service._rulers if svc.empire_service else {}

    # Validate ruler_iid against empire's ruler type and known rulers
    if ruler_iid:
        if ruler_iid not in rulers:
            return {"type": "set_ruler_wave_response", "success": False, "error": f"Unknown ruler {ruler_iid!r}"}
        if empire.ruler.type != ruler_iid:
            return {
                "type": "set_ruler_wave_response",
                "success": False,
                "error": f"Ruler type mismatch: empire ruler is {empire.ruler.type!r}, not {ruler_iid!r}",
            }

    # Find target army
    army = next((a for a in empire.armies if a.aid == aid), None)
    if army is None:
        return {"type": "set_ruler_wave_response", "success": False, "error": f"Army {aid} not found"}

    if wave_number < 0 or wave_number >= len(army.waves):
        return {"type": "set_ruler_wave_response", "success": False, "error": f"Wave {wave_number} not found"}

    wave = army.waves[wave_number]

    if ruler_iid:
        # Enforce one-ruler-per-wave: reset any other wave that already has this ruler as iid
        for a in empire.armies:
            for w in a.waves:
                if w.iid == ruler_iid and not (a.aid == aid and w.wave_id == wave.wave_id):
                    w.iid = "SLAVE"
        wave.iid = ruler_iid
    else:
        # Remove: restore to SLAVE (default critter)
        wave.iid = "SLAVE"

    log.info("set_ruler_wave uid=%d aid=%d wave=%d iid=%r", target_uid, aid, wave_number, wave.iid)
    return {
        "type": "set_ruler_wave_response",
        "success": True,
        "aid": aid,
        "wave_number": wave_number,
        "iid": wave.iid,
    }


async def handle_end_siege(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Handle ``end_siege`` — end the ongoing siege on sender's empire.

    TODO: Call empire.end_siege().
    """
    log.info("end_siege from uid=%d (not yet implemented)", sender_uid)
    return None


def _update_peak_army_cost(svc: Any, empire: Any) -> None:
    """Recalculate army costs for all armies and persist the highest value."""
    if svc.database is None or empire.uid == 0:
        return
    peak = max(
        (svc.empire_service.army_cumulative_cost_for(army, empire) for army in empire.armies),
        default=0.0,
    )
    import asyncio as _asyncio
    _asyncio.ensure_future(svc.database.record_empire_stat_max(empire.uid, "peak_army_cost", peak))


async def handle_buy_wave_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Buy a new wave for an army with gold.

    Cost based on total number of waves across all armies.
    """
    from gameserver.models.army import CritterWave

    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {
            "type": "buy_wave_response",
            "success": False,
            "error": f"No empire found for uid {target_uid}",
        }

    aid = getattr(message, 'aid', None)
    if aid is None:
        return {
            "type": "buy_wave_response",
            "success": False,
            "error": "Missing army ID (aid)",
        }

    # Find the army
    army = None
    for a in empire.armies:
        if a.aid == aid:
            army = a
            break

    if army is None:
        return {
            "type": "buy_wave_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    if svc.attack_service and svc.attack_service.is_army_in_battle(aid):
        return {"type": "buy_wave_response", "success": False, "error": "Cannot modify army while it is in battle"}

    # Calculate cost based on waves in this specific army
    wave_price = svc.empire_service.wave_price_for(empire, len(army.waves) + 1)

    # Check if player has enough gold
    current_gold = empire.resources.get('gold', 0.0)
    if current_gold < wave_price:
        return {
            "type": "buy_wave_response",
            "success": False,
            "error": f"Not enough gold (need {wave_price:.1f}, have {current_gold:.1f})",
        }

    # Deduct gold
    empire.resources['gold'] -= wave_price
    svc.telemetry.spend(target_uid, "wave", wave_price)

    # Create new wave with default critter (SLAVE) and 1 slot
    import gameserver.network.handlers._core as _core_mod
    new_wave = CritterWave(
        wave_id=_core_mod._next_wid,
        iid="SLAVE",
        slots=1,
    )
    _core_mod._next_wid += 1

    # Add to army
    army.waves.append(new_wave)

    log.info(f"Wave purchased for army {aid} by empire {empire.name} (uid={target_uid}) for {wave_price:.1f} gold")
    _update_peak_army_cost(svc, empire)

    return {
        "type": "buy_wave_response",
        "success": True,
        "aid": aid,
        "wave_id": new_wave.wave_id,
        "cost": round(wave_price, 2),
        "wave_count": len(army.waves),
    }


async def handle_buy_critter_slot_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Buy an additional critter slot for a wave with gold.

    Cost based on total number of critter slots across all waves.
    """
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {
            "type": "buy_critter_slot_response",
            "success": False,
            "error": f"No empire found for uid {target_uid}",
        }

    aid = getattr(message, 'aid', None)
    wave_number = getattr(message, 'wave_number', None)

    if aid is None or wave_number is None:
        return {
            "type": "buy_critter_slot_response",
            "success": False,
            "error": "Missing army ID (aid) or wave number",
        }

    # Find the army
    army = None
    for a in empire.armies:
        if a.aid == aid:
            army = a
            break

    if army is None:
        return {
            "type": "buy_critter_slot_response",
            "success": False,
            "error": f"Army {aid} not found",
        }

    # Find the wave
    if wave_number < 0 or wave_number >= len(army.waves):
        return {
            "type": "buy_critter_slot_response",
            "success": False,
            "error": f"Wave {wave_number} not found",
        }

    wave = army.waves[wave_number]

    # Calculate cost based on slots in this specific wave only
    slot_price = svc.empire_service.critter_slot_price_for(empire, wave.slots + 1)

    # Check if player has enough gold
    current_gold = empire.resources.get('gold', 0.0)
    if current_gold < slot_price:
        return {
            "type": "buy_critter_slot_response",
            "success": False,
            "error": f"Not enough gold (need {slot_price:.1f}, have {current_gold:.1f})",
        }

    # Deduct gold
    empire.resources['gold'] -= slot_price
    svc.telemetry.spend(target_uid, "critter_slot", slot_price, key=wave.iid)

    # Increase slot count
    old_slots = wave.slots
    wave.slots += 1

    log.info(f"Critter slot purchased for army {aid} wave {wave_number} by empire {empire.name} (uid={target_uid}) for {slot_price:.1f} gold (slots: {old_slots} → {wave.slots})")
    _update_peak_army_cost(svc, empire)

    return {
        "type": "buy_critter_slot_response",
        "success": True,
        "aid": aid,
        "wave_number": wave_number,
        "new_slots": wave.slots,
        "cost": round(slot_price, 2),
    }


async def handle_buy_wave_era_request(
    message: GameMessage, sender_uid: int,
) -> Optional[dict[str, Any]]:
    """Buy an era upgrade for a wave with gold. Max era index is 8 (FUTURE)."""
    MAX_ERA_INDEX = 8
    svc = _svc()
    target_uid = sender_uid if sender_uid > 0 else message.sender
    empire = svc.empire_service.get(target_uid)

    if empire is None:
        return {"type": "buy_wave_era_response", "success": False, "error": f"No empire found for uid {target_uid}"}

    aid = getattr(message, 'aid', None)
    wave_number = getattr(message, 'wave_number', None)

    if aid is None or wave_number is None:
        return {"type": "buy_wave_era_response", "success": False, "error": "Missing aid or wave_number"}

    army = next((a for a in empire.armies if a.aid == aid), None)
    if army is None:
        return {"type": "buy_wave_era_response", "success": False, "error": f"Army {aid} not found"}

    if svc.attack_service and svc.attack_service.is_army_in_battle(aid):
        return {"type": "buy_wave_era_response", "success": False, "error": "Cannot modify army while it is in battle"}

    if wave_number < 0 or wave_number >= len(army.waves):
        return {"type": "buy_wave_era_response", "success": False, "error": f"Wave {wave_number} not found"}

    wave = army.waves[wave_number]

    if wave.max_era >= MAX_ERA_INDEX:
        return {"type": "buy_wave_era_response", "success": False, "error": "Wave already at maximum era"}

    era_price = svc.empire_service.wave_era_price_for(empire, wave.max_era + 1)
    current_gold = empire.resources.get('gold', 0.0)
    if current_gold < era_price:
        return {"type": "buy_wave_era_response", "success": False, "error": f"Not enough gold (need {era_price:.1f}, have {current_gold:.1f})"}

    empire.resources['gold'] -= era_price
    svc.telemetry.spend(target_uid, "wave_era", era_price, key=wave.iid)
    old_era = wave.max_era
    wave.max_era += 1

    next_price = svc.empire_service.wave_era_price_for(empire, wave.max_era + 1) if wave.max_era < MAX_ERA_INDEX else None
    log.info(f"Wave era upgraded for army {aid} wave {wave_number} by uid={target_uid}: era {old_era} → {wave.max_era} for {era_price:.1f} gold")
    _update_peak_army_cost(svc, empire)

    return {
        "type": "buy_wave_era_response",
        "success": True,
        "aid": aid,
        "wave_number": wave_number,
        "new_max_era": wave.max_era,
        "cost": round(era_price, 2),
        "next_era_price": round(next_price, 2) if next_price is not None else None,
    }
