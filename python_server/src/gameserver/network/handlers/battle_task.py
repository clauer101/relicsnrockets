"""Battle task helpers — battle loop, loot, event handler factories.

Split from battle.py to keep files under 1000 lines (T3.1).
All public names are re-exported from battle.py so external callers are unchanged.
"""
from __future__ import annotations

from gameserver.models.tile_types import NON_TOWER_TILE_TYPES

import asyncio
import logging
import time
from typing import Any, Callable, TYPE_CHECKING

if TYPE_CHECKING:
    from gameserver.engine.battle_service import BattleService
    from gameserver.models.battle import BattleState
    from gameserver.util.events import (
        AttackPhaseChanged,
        BattleObserverBroadcast,
        BattleStartRequested,
        ItemCompleted,
        SpyArrived,
    )

from gameserver.util import effects as fx

log = logging.getLogger(__name__)


def _svc() -> Any:
    from gameserver.network.handlers._core import _svc as _core_svc
    return _core_svc()


def _tile_type(v: Any) -> str:
    from gameserver.network.handlers._core import _tile_type as _core_tile_type
    return _core_tile_type(v)


def _tile_select(v: Any, item_default: str = "first") -> str:
    from gameserver.network.handlers._core import _tile_select as _core_tile_select
    return _core_tile_select(v, item_default)


def _get_active_battles() -> Any:
    from gameserver.network.handlers._core import _active_battles
    return _active_battles


def _sync_battle_structures(battle: "BattleState", tiles: dict[str, Any], items_dict: dict[str, Any]) -> list[int]:
    """Sync battle.structures from the current tile map.

    Adds towers placed after battle started, removes demolished towers, and leaves
    untouched towers intact so their reload timers and targeting state survive.
    Returns list of newly added SIDs.
    """
    from gameserver.models.structure import structure_from_item
    from gameserver.models.hex import HexCoord

    new_pos_types: dict[tuple[int, int], tuple[str, str]] = {}
    for tile_key, tile_val in tiles.items():
        tile_type = _tile_type(tile_val)
        if tile_type not in NON_TOWER_TILE_TYPES:
            q, r = map(int, tile_key.split(","))
            new_pos_types[(q, r)] = (tile_type, _tile_select(tile_val))

    sids_to_remove = [
        s.sid for s in battle.structures.values()
        if (s.position.q, s.position.r) not in new_pos_types
           or new_pos_types[(s.position.q, s.position.r)][0] != s.iid
    ]
    for sid in sids_to_remove:
        s = battle.structures.pop(sid)
        log.info("[sync_structures] Removed structure sid=%d iid=%s at (%d,%d)",
                 s.sid, s.iid, s.position.q, s.position.r)

    existing_pos: set[tuple[int, int]] = {
        (s.position.q, s.position.r) for s in battle.structures.values()
    }
    next_sid = max(battle.structures.keys(), default=0) + 1
    new_sids: list[int] = []

    for (q, r), (tile_type, tile_select) in new_pos_types.items():
        if (q, r) in existing_pos:
            continue
        item = items_dict.get(tile_type)
        if not item:
            continue
        structure = structure_from_item(
            sid=next_sid, iid=tile_type, position=HexCoord(q, r),
            item=item, select_override=tile_select,
        )
        battle.structures[next_sid] = structure
        new_sids.append(next_sid)
        log.info("[sync_structures] Added structure sid=%d iid=%s at (%d,%d)",
                 next_sid, tile_type, q, r)
        next_sid += 1

    return new_sids


async def _log_battle_stats(
    battle: "BattleState",
    database: Any,
    loot: dict[str, Any],
    stolen_artifacts: "list[tuple[str, int]]",
    empire_service: Any = None,
) -> None:
    """Record post-battle empire stats to the database (fire-and-forget safe)."""
    from gameserver.engine.ai_service import AI_UID as _AI_UID
    from gameserver.util.eras import ERA_ORDER as _ERA_ORDER_STATS

    is_ai = _AI_UID in battle.attacker_uids
    opp = "ai" if is_ai else "human"
    def_uid = battle.defender.uid if battle.defender else 0
    human_atk_uids = [u for u in battle.attacker_uids if u != _AI_UID]
    elapsed_ms = int(battle.elapsed_ms or 0)
    now = time.time()

    if battle.defender_won:
        await database.record_empire_stat(def_uid, **{f"defense_won_{opp}": 1})
        for auid in human_atk_uids:
            await database.record_empire_stat(auid, **{f"attacks_lost_{opp}": 1})
        if battle.defender_life_at_end is not None and battle.defender_life_at_end < 2.0:
            await database.record_empire_stat(def_uid, one_hp_def_wins=1)
    else:
        await database.record_empire_stat(def_uid, **{f"defense_lost_{opp}": 1})
        for auid in human_atk_uids:
            await database.record_empire_stat(auid, **{f"attacks_won_{opp}": 1})

    # Era-comparison stats for human attackers
    if empire_service is not None and battle.defender is not None:
        def_emp = battle.defender
        def_era = empire_service.get_current_era(def_emp)
        def_era_idx = _ERA_ORDER_STATS.index(def_era) if def_era in _ERA_ORDER_STATS else 0
        for auid in human_atk_uids:
            atk_emp = empire_service.get(auid)
            if atk_emp is None:
                continue
            atk_era = empire_service.get_current_era(atk_emp)
            atk_era_idx = _ERA_ORDER_STATS.index(atk_era) if atk_era in _ERA_ORDER_STATS else 0
            if atk_era_idx > def_era_idx:
                # Attacker is in a higher era — cowardly downward attack
                await database.record_empire_stat(auid, coward_attacks=1)
            if not battle.defender_won and def_era_idx > atk_era_idx:
                # Attacker won against a higher-era defender — lucky punch
                levels = def_era_idx - atk_era_idx
                await database.record_empire_stat_max(auid, "max_lucky_punch_levels", levels)

    await database.record_empire_stat_max(def_uid, "longest_battle_ms", elapsed_ms)
    # Distinct attackers in this single battle; the AI counts as at most one attacker.
    distinct_attackers = len(human_atk_uids) + (1 if is_ai else 0)
    await database.record_empire_stat_max(def_uid, "peak_incoming_attacks", distinct_attackers)

    ckilled = int(battle.critters_killed or 0)
    if ckilled > 0:
        await database.record_empire_stat(def_uid, critters_killed=ckilled)

    def_gold = float(battle.defender_gold_earned or 0.0)
    if def_gold > 0:
        await database.record_empire_stat_float(def_uid, "defense_gold_earned", def_gold)

    if not battle.defender_won and loot:
        culture_stolen = float(loot.get("culture", 0.0) or 0.0)
        if culture_stolen > 0:
            await database.record_empire_stat_float(def_uid, "culture_stolen", culture_stolen)
        kdata = loot.get("knowledge")
        if kdata:
            research_stolen = float(kdata.get("amount", 0.0) or 0.0)
            if research_stolen > 0:
                await database.record_empire_stat_float(def_uid, "research_stolen", research_stolen)
        for auid in human_atk_uids:
            per_atk = loot.get("per_attacker", {}).get(auid, {})
            c_won = float(per_atk.get("culture", 0.0) or 0.0)
            if c_won > 0:
                await database.record_empire_stat_float(auid, "culture_won", c_won)
            if kdata:
                r_won = float(kdata.get("per_winner", 0.0) or 0.0)
                if r_won > 0:
                    await database.record_empire_stat_float(auid, "research_won", r_won)

    # Per-winner stolen count for this battle (for multi-steal trophy)
    stolen_per_winner: dict[int, int] = {}
    for stolen_iid, winner_uid in stolen_artifacts:
        await database.record_empire_stat(winner_uid, artifacts_stolen=1)
        await database.record_artifact_acquired(winner_uid, stolen_iid, now)
        await database.record_artifact_lost(def_uid, stolen_iid, now)
        stolen_per_winner[winner_uid] = stolen_per_winner.get(winner_uid, 0) + 1
    if stolen_artifacts:
        # Track max stolen/lost in a single battle
        for winner_uid, count in stolen_per_winner.items():
            await database.record_empire_stat_max(winner_uid, "max_artifacts_stolen_one_battle", count)
            winner = empire_service.get(winner_uid) if empire_service is not None else None
            if winner is not None:
                await database.record_empire_stat_max(
                    winner_uid, "peak_artifacts_held", len(winner.artifacts),
                )
        await database.record_empire_stat_max(def_uid, "max_artifacts_lost_one_battle", len(stolen_artifacts))


async def _check_battle_trophies(battle: "BattleState", svc: Any) -> None:
    """Fire-and-forget: check and award trophies for all participants after a battle."""
    from gameserver.engine.ai_service import AI_UID as _AI_UID

    # Give _log_battle_stats a moment to commit its increments
    await asyncio.sleep(0.1)

    uids_to_check: list[int] = []
    if battle.defender and battle.defender.uid != _AI_UID:
        uids_to_check.append(battle.defender.uid)
    for uid in battle.attacker_uids:
        if uid != _AI_UID:
            uids_to_check.append(uid)

    for uid in uids_to_check:
        try:
            empire = svc.empire_service.get(uid) if svc.empire_service else None
            newly_awarded = await svc.trophy_service.check_and_award(uid, empire)
            if newly_awarded and svc.empire_service and empire is not None:
                svc.empire_service.recalculate_effects(empire)
                # Push notification to connected player
                if svc.server is not None:
                    for iid in newly_awarded:
                        try:
                            await svc.server.send_to(uid, {"type": "trophy_awarded", "iid": iid})
                        except Exception:
                            pass
        except Exception:
            log.warning("_check_battle_trophies failed for uid=%d", uid, exc_info=True)


async def _run_battle_task(
    bid: int,
    battle: "BattleState",
    battle_svc: "BattleService",
    send_fn: Any,
    broadcast_interval_ms: float = 250.0,
) -> None:
    """Wrapper for the async battle loop with cleanup and resource transfer."""
    task = asyncio.current_task()
    if task is not None:
        import gameserver.network.handlers._core as _core_mod
        _core_mod._battle_tasks[bid] = task

    svc = _svc()
    _summary_sent = False
    _crashed = False  # crashed battles do not count towards AI heat

    try:
        await battle_svc.run_battle(battle, send_fn, broadcast_interval_ms)
    except asyncio.TimeoutError:
        import traceback
        log.error("[battle] bid=%d asyncio.TimeoutError (unexpected): %s", bid, traceback.format_exc())
        _crashed = True
        battle.defender_won = True
        battle.is_finished = True
        try:
            await battle_svc.send_summary(battle, send_fn, loot={})
            _summary_sent = True
        except Exception:
            # Best-effort: client may have disconnected — swallow to avoid masking the outer crash
            log.debug("send_summary failed after timeout recovery", exc_info=True)
    except Exception:
        import traceback
        log.error("Battle loop crashed: %s", traceback.format_exc())
        _crashed = True

        battle.defender_won = True
        battle.is_finished = True

        from gameserver.engine.ai_service import AI_UID as _AI_UID
        for _army in battle.armies.values():
            _uid = _army.uid
            _emp = svc.empire_service.get(_uid) if svc.empire_service else None
            if _emp is None or _emp.uid == _AI_UID:
                continue
            for wave in _army.waves:
                wave.num_critters_spawned = 0
                wave.next_critter_ms = 0
            log.info("[battle] bid=%d army '%s' (uid=%d) reset after crash", bid, _army.name, _uid)

        try:
            await battle_svc.send_summary(battle, send_fn, loot={})
            _summary_sent = True
        except Exception:
            # Client may have disconnected during crash recovery — swallow silently
            log.debug("send_summary failed during crash recovery", exc_info=True)

    try:
        log.info("[battle] bid=%d complete: attacker_wins=%s", bid, not battle.defender_won)

        loot: dict[str, Any] = {}
        attacker_won = battle.defender_won is False
        if battle.defender is not None:
            battle.defender_life_at_end = float(battle.defender.resources.get("life", 0.0))

        # Anti-farming protection: penalize only the uids in battle.farming_attacker_uids
        # (decided once at battle creation) that actually won this battle. Recording
        # only happens on a real win, so the rolling count advances correctly.
        penalized_uids: set[int] = set()
        if attacker_won and battle.farming_attacker_uids:
            battle_uids = {a.uid for a in battle.armies.values()}
            penalized_uids = battle.farming_attacker_uids & battle_uids
        if attacker_won and battle.defender is not None:
            from gameserver.engine.ai_service import AI_UID as _AI_UID_FARM_LOG
            if battle.defender.uid != _AI_UID_FARM_LOG:
                _now_ts = int(time.time())
                for _uid in {a.uid for a in battle.armies.values()} - {_AI_UID_FARM_LOG}:
                    await svc.database.record_attacker_win(_uid, battle.defender.uid, _now_ts)

        if attacker_won:
            loot = _compute_and_apply_loot(battle, svc, penalized_uids=penalized_uids, attacker_won=True)
        elif battle.critters_reached > 0:
            loot = _compute_and_apply_loot(battle, svc, penalized_uids=penalized_uids, attacker_won=False)
        if not attacker_won and battle.critters_reached <= 0:
            # _compute_and_apply_loot did not run (clean defense), so restore life here.
            life_restored = _apply_life_restore(battle, svc)
            if life_restored > 0:
                loot["life_restored"] = round(life_restored, 2)
        stolen_artifacts, steal_chances, army_multipliers = _apply_artifact_steal(battle, svc, attacker_won)
        if stolen_artifacts:
            loot["artifacts"] = [{"iid": iid, "winner_uid": uid} for iid, uid in stolen_artifacts]

        ruler_xp_gained, ruler_xp_pvp_bonus = _award_ruler_xp(battle, svc, attacker_won, penalized_uids=penalized_uids)

        # PvP gold bonus: defender earns double when a human attacker is in a higher era
        from gameserver.engine.ai_service import AI_UID as _AI_UID_PVP
        from gameserver.util.eras import ERA_ORDER as _ERA_ORDER_PVP
        pvp_gold_bonus = 0.0
        if battle.defender and battle.defender_gold_earned > 0 and svc.empire_service:
            def_era_idx = _ERA_ORDER_PVP.index(
                svc.empire_service.get_current_era(battle.defender)
            ) if svc.empire_service.get_current_era(battle.defender) in _ERA_ORDER_PVP else 0
            for _atk_uid in battle.attacker_uids:
                if _atk_uid == _AI_UID_PVP:
                    continue
                _atk_emp = svc.empire_service.get(_atk_uid)
                if _atk_emp is None:
                    continue
                _atk_era = svc.empire_service.get_current_era(_atk_emp)
                _atk_era_idx = _ERA_ORDER_PVP.index(_atk_era) if _atk_era in _ERA_ORDER_PVP else 0
                if _atk_era_idx > def_era_idx:
                    pvp_gold_bonus = battle.defender_gold_earned
                    battle.defender.resources["gold"] = (
                        battle.defender.resources.get("gold", 0.0) + pvp_gold_bonus
                    )
                    log.info(
                        "[battle] bid=%d PvP gold bonus: +%.1f for defender uid=%d"
                        " (attacker era %s > defender era %s)",
                        bid, pvp_gold_bonus, battle.defender.uid, _atk_era,
                        svc.empire_service.get_current_era(battle.defender),
                    )
                    break

        critter_gold_bonus = _apply_critter_gold_bonus(battle)

        if attacker_won or stolen_artifacts or loot:
            await battle_svc.send_summary(battle, send_fn, loot, ruler_xp_gained, pvp_gold_bonus, ruler_xp_pvp_bonus, artifact_steal_chances=steal_chances, army_steal_multipliers=army_multipliers, critter_gold_bonus=critter_gold_bonus)
        elif not _summary_sent:
            await battle_svc.send_summary(battle, send_fn, loot={}, ruler_xp_gained=ruler_xp_gained, pvp_gold_bonus=pvp_gold_bonus, ruler_xp_pvp_bonus=ruler_xp_pvp_bonus, artifact_steal_chances=steal_chances, army_steal_multipliers=army_multipliers, critter_gold_bonus=critter_gold_bonus)

        from gameserver.models.attack import AttackPhase
        from gameserver.engine.ai_service import AI_UID
        for aid in battle.attack_ids:
            attack = svc.attack_service.get(aid)
            if attack:
                attack.phase = AttackPhase.FINISHED
                log.info("[battle] Attack %d marked as FINISHED (bid=%d)", aid, bid)
            else:
                log.warning("[battle] Could not find attack_id=%d to mark FINISHED (bid=%d)", aid, bid)

        for army in battle.armies.values():
            uid = army.uid
            emp = svc.empire_service.get(uid) if svc.empire_service else None
            if emp is None or emp.uid == AI_UID:
                continue
            for wave in army.waves:
                wave.num_critters_spawned = 0
                wave.next_critter_ms = 0
            log.info("[battle] bid=%d army '%s' (uid=%d) waves reset after battle end", bid, army.name, uid)

        heat_change = None
        if svc.ai_service is not None and not _crashed:
            heat_change = svc.ai_service.on_battle_result(battle)

        if svc.database is not None:
            asyncio.ensure_future(
                _log_battle_stats(battle, svc.database, loot, stolen_artifacts, svc.empire_service)
            )
            if svc.trophy_service is not None and svc.empire_service is not None:
                asyncio.ensure_future(
                    _check_battle_trophies(battle, svc)
                )

        if AI_UID in battle.attacker_uids and svc.database is not None and svc.empire_service is not None:
            from gameserver.util.ai_battle_log import log_ai_battle
            _ai_army = next((a for a in battle.armies.values() if a.uid == AI_UID), None)
            _ai_army_name = _ai_army.name if _ai_army else "AI"
            asyncio.ensure_future(log_ai_battle(battle, svc.empire_service, svc.database, _ai_army_name))

        if svc.ai_service is not None:
            svc.ai_service.cleanup_inactive_armies(svc.empire_service, svc.attack_service)

        replay_key = ""
        if battle.recorder is not None:
            saved_path = battle.recorder.save()
            replay_key = battle.recorder.replay_key or ""
            if not saved_path:
                log.warning("[battle] bid=%d replay not saved — sending inbox messages anyway", bid)
        if svc.database:
            def_name = battle.defender.name if battle.defender else "?"
            total_waves = sum(len(a.waves) for a in battle.armies.values())
            dur_s = battle.elapsed_ms / 1000
            dur_m, dur_sec = int(dur_s // 60), int(dur_s % 60)
            dur_str = f"{dur_m}m {dur_sec}s" if dur_m > 0 else f"{dur_sec}s"
            defender_won = bool(battle.defender_won)

            # Build defender inbox body (lists all attackers with their army names)
            atk_names = []
            for uid in battle.attacker_uids:
                emp = svc.empire_service.get(uid) if svc.empire_service else None
                emp_name = emp.name if emp else str(uid)
                uid_army_names = [a.name for a in battle.armies.values() if a.uid == uid and a.name]
                if uid_army_names:
                    atk_names.append(f"{emp_name} ({', '.join(uid_army_names)})")
                else:
                    atk_names.append(emp_name)
            atk_names_str = ", ".join(atk_names) if atk_names else "?"

            loot_def_lines = ""
            if loot:
                culture_stolen = loot.get("culture", 0.0)
                knowledge_loot = loot.get("knowledge")
                artifacts_loot = loot.get("artifacts", [])
                if culture_stolen > 0:
                    per_atk_all = loot.get("per_attacker", {})
                    total_penalty_lost = sum(v.get("culture_era_penalty_lost", 0.0) for v in per_atk_all.values())
                    if total_penalty_lost > 0.01:
                        era_note = f" ({total_penalty_lost:.1f} reduced due to era penalty)"
                    else:
                        era_note = ""
                    loot_def_lines += f"🎭 Culture: -{culture_stolen:.1f}{era_note}\n"
                gold_stolen = loot.get("gold", 0.0)
                if gold_stolen > 0:
                    loot_def_lines += f"💰 Gold: -{gold_stolen:.0f}\n"
                if knowledge_loot:
                    k_name = knowledge_loot.get("name", knowledge_loot.get("iid", "?"))
                    k_pct  = knowledge_loot.get("pct", 0.0)
                    k_amt  = knowledge_loot.get("amount", 0.0)
                    loot_def_lines += f"📖 {k_pct:.0f}% of {k_name} → -{k_amt:.0f} research effort\n"
                for art in artifacts_loot:
                    art_iid = art.get("iid", "")
                    art_item = svc.upgrade_provider.items.get(art_iid) if svc.upgrade_provider else None
                    art_name = art_item.name if art_item else art_iid
                    art_winner_uid = art.get("winner_uid")
                    art_winner_emp = svc.empire_service.get(art_winner_uid) if svc.empire_service and art_winner_uid else None
                    art_winner_name = art_winner_emp.name if art_winner_emp else str(art_winner_uid)
                    loot_def_lines += f"⚜ {art_name} stolen by {art_winner_name}\n"

            pvp_bonus_line = (
                f"⚡ PvP Bonus:  +{int(pvp_gold_bonus)} gold (×2 vs player)\n"
                if pvp_gold_bonus > 0 else ""
            )
            antifarm_bonus_line = (
                "🛡 Anti-farm bonus: 3x gold (this attacker has beaten you too often recently)\n"
                if set(battle.attacker_uids) & battle.farming_attacker_uids else ""
            )
            critter_gold_bonus_line = (
                f"🐜 Critter Gold Bonus: +{int(critter_gold_bonus)} gold\n"
                if critter_gold_bonus > 0 else ""
            )
            life_lost = float(battle.defender_losses.get("life", 0.0))
            life_lost_line = f"❤ Life lost:  -{life_lost:g}\n" if life_lost > 0 else ""
            heat_line = (
                f"🔥 AI heat:    {heat_change[0]} → {heat_change[1]}\n" if heat_change else ""
            )
            def_result = "🛡 You Won!" if defender_won else "🛡 You Lost!"
            def_body = (
                f"{def_result}\n"
                f"────────────────────\n"
                f"⚔ Attacker(s): {atk_names_str}\n"
                f"📋 Waves:      {total_waves}\n"
                f"────────────────────\n"
                f"🐛 Spawned:   {battle.critters_spawned}\n"
                f"💀 Killed:    {battle.critters_killed}\n"
                f"🏰 Reached:   {battle.critters_reached}\n"
                f"{life_lost_line}"
                f"🗼 Towers:    {len(battle.structures)}\n"
                f"💰 Earned:    +{int(battle.defender_gold_earned)} gold\n"
                f"{pvp_bonus_line}"
                f"{antifarm_bonus_line}"
                f"{critter_gold_bonus_line}"
                f"{loot_def_lines}"
                f"{heat_line}"
                f"⏱ Duration:  {dur_str}\n"
                f"────────────────────\n"
                f"▶ Replay: #replay/{replay_key}"
            )
            if battle.defender:
                await svc.database.send_message(0, battle.defender.uid, def_body)

            # Build per-attacker inbox body (one message per unique attacker uid)
            seen_inbox_uids: set[int] = set()
            for uid in battle.attacker_uids:
                if uid == AI_UID or uid in seen_inbox_uids:
                    continue
                seen_inbox_uids.add(uid)
                emp = svc.empire_service.get(uid) if svc.empire_service else None
                if emp is None:
                    continue
                # Aggregate all armies for this uid
                uid_armies = [a for a in battle.armies.values() if a.uid == uid]
                army_name = uid_armies[0].name if uid_armies else "?"
                army_waves = sum(len(a.waves) for a in uid_armies)
                loot_atk_lines = ""
                if loot:
                    per_atk = loot.get("per_attacker", {}).get(uid, {})
                    atk_culture = per_atk.get("culture", 0.0)
                    knowledge_loot = loot.get("knowledge")
                    artifacts_loot = loot.get("artifacts", [])
                    if atk_culture > 0:
                        if per_atk.get("culture_era_penalty"):
                            lost = per_atk.get("culture_era_penalty_lost", 0.0)
                            era_note = f" (-{lost:.1f} era penalty)"
                        else:
                            era_note = ""
                        loot_atk_lines += f"🎭 Culture: +{atk_culture:.1f}{era_note}\n"
                    atk_gold = per_atk.get("gold", 0.0)
                    if atk_gold > 0:
                        loot_atk_lines += f"💰 Gold: +{atk_gold:.0f}\n"
                    if per_atk.get("antifarm_penalty"):
                        loot_atk_lines += "🛡 Anti-farm protection: you've beaten this defender too often — culture reduced, no ruler XP.\n"
                    if knowledge_loot:
                        k_name = knowledge_loot.get("name", knowledge_loot.get("iid", "?"))
                        k_pct  = knowledge_loot.get("pct", 0.0)
                        k_per  = knowledge_loot.get("per_winner")
                        k_amt  = knowledge_loot.get("amount", 0.0)
                        if k_per is not None and len(battle.attacker_uids) > 1:
                            loot_atk_lines += f"📖 +{k_per:.0f} {k_name} research (+{k_amt:.0f} total shared)\n"
                        else:
                            loot_atk_lines += f"📖 +{k_amt:.0f} {k_name} research ({k_pct:.0f}%)\n"
                    for art in artifacts_loot:
                        if art.get("winner_uid") == uid:
                            art_iid = art.get("iid", "")
                            art_item = svc.upgrade_provider.items.get(art_iid) if svc.upgrade_provider else None
                            art_name = art_item.name if art_item else art_iid
                            loot_atk_lines += f"⚜ {art_name} acquired\n"

                ruler_xp_line = ""
                if uid in ruler_xp_gained:
                    xp_bonus = ruler_xp_pvp_bonus.get(uid, 0.0) if ruler_xp_pvp_bonus else 0.0
                    xp_bonus_note = f" (incl. ⚡+{int(xp_bonus)} era bonus)" if xp_bonus > 0 else ""
                    ruler_xp_line = f"👑 Ruler XP:  +{int(ruler_xp_gained[uid])}{xp_bonus_note}\n"
                ruler_steal_line = ""
                if battle.ruler_reached_goal:
                    _cfg_default = getattr(svc.game_config, "ruler_artifact_steal_bonus", 0.15) if svc.game_config else 0.15
                    _steal_pct = int(emp.get_effect("ruler_artifact_steal_bonus", _cfg_default) * 100) if emp is not None else int(_cfg_default * 100)
                    ruler_steal_line = f"⚜ Ruler bonus: +{_steal_pct}% artifact steal chance\n"
                steal_chance_line = ""
                if uid in steal_chances:
                    _final = steal_chances[uid]
                    _mult = army_multipliers.get(uid, 1.0)
                    _final_pct = round(_final * 100, 1)
                    if _mult < 1.0 and _mult > 0:
                        _raw_pct = round(_final / _mult * 100, 1)
                        steal_chance_line = f"⚜ Steal chance: {_final_pct}% ({_raw_pct}% x {_mult:.2f})\n"
                    else:
                        steal_chance_line = f"⚜ Steal chance: {_final_pct}%\n"
                atk_result = "⚔ You Won!" if not defender_won else "⚔ You Lost!"
                atk_body = (
                    f"{atk_result}\n"
                    f"────────────────────\n"
                    f"🛡 Defender:  {def_name}\n"
                    f"📋 Army:      {army_name} ({army_waves} waves)\n"
                    f"────────────────────\n"
                    f"🐛 Spawned:   {battle.critters_spawned}\n"
                    f"💀 Killed:    {battle.critters_killed}\n"
                    f"🏰 Reached:   {battle.critters_reached}\n"
                    f"{life_lost_line}"
                    f"{loot_atk_lines}"
                    f"{steal_chance_line}"
                    f"{ruler_xp_line}"
                    f"{ruler_steal_line}"
                    f"⏱ Duration:  {dur_str}\n"
                    f"────────────────────\n"
                    f"▶ Replay: #replay/{replay_key}"
                )
                await svc.database.send_message(0, uid, atk_body)

    except Exception:
        import traceback
        log.error("[battle] bid=%d post-battle cleanup crashed: %s", bid, traceback.format_exc())
    finally:
        import gameserver.network.handlers._core as _core_mod
        _core_mod._battle_tasks.pop(bid, None)
        if battle.defender:
            _get_active_battles().pop(battle.defender.uid, None)


def _apply_critter_gold_bonus(battle: "BattleState") -> float:
    """Award the defender a bonus of `critter_gold_modifier × defender_gold_earned`.

    `critter_gold_modifier` is a knowledge-unlocked empire effect (see
    docs/EFFECTSGUIDE.md). Returns the bonus amount granted (0 if none).
    """
    if battle.defender is None or battle.defender_gold_earned <= 0:
        return 0.0
    modifier = battle.defender.effects.get("critter_gold_modifier", 0.0)
    if not modifier:
        return 0.0
    bonus = modifier * battle.defender_gold_earned
    battle.defender.resources["gold"] = battle.defender.resources.get("gold", 0.0) + bonus
    log.info(
        "[battle] bid=%d critter gold bonus: +%.1f for defender uid=%d (modifier=%.3f)",
        battle.bid, bonus, battle.defender.uid, modifier,
    )
    return bonus


def _award_ruler_xp(
    battle: "BattleState", svc: Any, attacker_won: bool, penalized_uids: "set[int] | None" = None,
) -> "tuple[dict[int, float], dict[int, float]]":
    """Award XP to the ruler of each human attacker empire based on battle outcome.

    Returns (gained, pvp_xp_bonus):
        gained       – uid -> total XP awarded (including any bonus)
        pvp_xp_bonus – uid -> bonus XP from attacking a higher-era defender (0 if none)

    `penalized_uids` (anti-farming protection) get no XP at all — left absent
    from `gained`, which the message layer already renders as "no ruler XP
    line" with no further change needed there.
    """
    from gameserver.engine.ai_service import AI_UID
    penalized_uids = penalized_uids or set()
    gained: dict[int, float] = {}
    pvp_xp_bonus: dict[int, float] = {}
    if svc.empire_service is None:
        return gained, pvp_xp_bonus
    era_order = svc.empire_service._ERA_ORDER
    def_era_idx = 0
    if battle.defender is not None:
        def_era_key = svc.empire_service.get_current_era(battle.defender)
        def_era_idx = era_order.index(def_era_key) + 1 if def_era_key in era_order else 1
    for army in battle.armies.values():
        uid = army.uid
        if uid == AI_UID or uid in penalized_uids:
            continue
        emp = svc.empire_service.get(uid)
        if emp is None:
            continue
        # Only award XP if the ruler participated in this army's waves
        ruler_type = emp.ruler.type if emp.ruler else ""
        if not ruler_type or not any(w.iid == ruler_type for w in army.waves):
            continue
        gc = svc.game_config
        xp_per_kill = gc.ruler_xp_per_kill if gc else 1.0
        xp_per_reached = gc.ruler_xp_per_reached_per_era if gc else 10.0
        xp_victory = gc.ruler_xp_victory_per_era if gc else 50.0
        xp = 0.0
        xp += float(battle.kills_era_xp_sum) * xp_per_kill
        xp += float(battle.critters_reached_slots) * xp_per_reached * def_era_idx
        if attacker_won:
            xp += xp_victory * def_era_idx * def_era_idx
        # Double XP when the defender is in a higher era than the attacker
        atk_era_key = svc.empire_service.get_current_era(emp)
        atk_era_idx = era_order.index(atk_era_key) + 1 if atk_era_key in era_order else 1
        bonus = 0.0
        if def_era_idx > atk_era_idx and xp > 0:
            bonus = xp
            xp *= 2
        if xp > 0:
            emp.ruler.xp += xp
            emp.ruler.level = svc.empire_service.ruler_level_from_xp(emp.ruler.xp)
            svc.empire_service.recalculate_effects(emp)
            gained[uid] = xp
            pvp_xp_bonus[uid] = bonus
            log.info(
                "[ruler_xp] uid=%d ruler='%s' +%.0f XP (total=%.0f level=%d%s)",
                uid, emp.ruler.name, xp, emp.ruler.xp, emp.ruler.level,
                f", incl. +{bonus:.0f} era-advantage bonus" if bonus > 0 else "",
            )
    return gained, pvp_xp_bonus


def _critter_power(item: Any) -> float:
    """Single-critter combat score: health × (1+armour) × (1+speed)."""
    health = float(getattr(item, "health", 1.0))
    armour = float(getattr(item, "armour", 0.0))
    speed  = float(getattr(item, "speed",  0.15))
    return health * (1.0 + armour) * (1.0 + speed)


def _army_power(army: Any, items_by_iid: dict[str, Any]) -> float:
    """Combat effectiveness score: Σ count × power, including spawn-on-death children.

    Mirrors calcDifficulty() from web/tools/ai-waves.html.
    """
    score = 0.0
    for wave in getattr(army, "waves", []):
        item = items_by_iid.get(wave.iid)
        if not item:
            continue
        critter_slots = max(1.0, float(getattr(item, "slots", 1.0)))
        count = float(wave.slots) / critter_slots
        score += count * _critter_power(item)
        for child_iid, child_count in (getattr(item, "spawn_on_death", None) or {}).items():
            child = items_by_iid.get(child_iid)
            if child:
                score += count * child_count * _critter_power(child)
    return score


def _army_steal_multiplier(army: Any, era_idx: int, items_by_iid: dict[str, Any], gc: Any) -> float:
    """Return a [min_mult, 1.0] multiplier based on how powerful the army is for its era."""
    power = _army_power(army, items_by_iid)
    thresholds: list[float] = getattr(gc, "steal_power_thresholds", [200.0]) if gc else [200.0]
    idx = max(0, min(era_idx, len(thresholds) - 1))
    threshold = float(thresholds[idx])
    min_mult: float = getattr(gc, "steal_min_multiplier", 0.10) if gc else 0.10
    if threshold <= 0:
        return 1.0
    return max(min_mult, min(1.0, power / threshold))


def _apply_artifact_steal(
    battle: "BattleState", svc: Any, attacker_won: bool
) -> "tuple[list[tuple[str, int]], dict[int, float], dict[int, float]]":
    """Roll artifact steals for every artifact the defender holds.

    Returns (stolen, steal_chances, army_multipliers) where:
      stolen           = list of (artifact_iid, winner_uid)
      steal_chances    = dict uid → final steal chance used
      army_multipliers = dict uid → army strength multiplier [0.1, 1.0]
    AI attackers never steal artifacts.
    """
    import random as _random
    from gameserver.engine.ai_service import AI_UID as _AI_UID
    from gameserver.util.eras import ERA_ORDER as _ERA_ORDER

    if not battle.defender:
        return [], {}, {}

    human_uids = [uid for uid in battle.attacker_uids if uid != _AI_UID]
    if not human_uids:
        return [], {}, {}

    victim = battle.defender
    if not victim.artifacts:
        return [], {}, {}
    items_by_iid = svc.upgrade_provider.items if svc.upgrade_provider else {}

    cfg = svc.game_config
    effect_key = "artifact_steal_victory_modifier" if attacker_won else "artifact_steal_defeat_modifier"
    base_cfg_key = "base_artifact_steal_victory" if attacker_won else "base_artifact_steal_defeat"
    base_chance = getattr(cfg, base_cfg_key, 0.5 if attacker_won else 0.05) if cfg else (0.5 if attacker_won else 0.05)
    cfg_ruler_steal_default = getattr(cfg, "ruler_artifact_steal_bonus", 0.15) if cfg else 0.15

    # Per-attacker chance computed once before any transfers (attacker_chances stays fixed)
    attacker_chances: list[tuple[int, float]] = []
    steal_chances: dict[int, float] = {}
    army_multipliers: dict[int, float] = {}
    for uid in human_uids:
        emp = svc.empire_service.get(uid) if svc.empire_service else None
        modifier = emp.get_effect(effect_key, 0.0) if emp is not None else 0.0
        ruler_steal_bonus = 0.0
        if battle.ruler_reached_goal:
            ruler_steal_bonus = emp.get_effect("ruler_artifact_steal_bonus", cfg_ruler_steal_default) if emp is not None else cfg_ruler_steal_default
        raw_chance = base_chance + modifier + ruler_steal_bonus

        uid_armies = [a for a in battle.armies.values() if a.uid == uid]
        era_key = svc.empire_service.get_current_era(emp) if (svc.empire_service and emp) else "stone"
        era_idx = _ERA_ORDER.index(era_key) if era_key in _ERA_ORDER else 0
        multiplier = max(
            (_army_steal_multiplier(a, era_idx, items_by_iid, cfg) for a in uid_armies),
            default=1.0,
        )
        chance = raw_chance * multiplier
        log.info(
            "[LOOT] steal_chance uid=%d  base=%.3f+mod=%.3f+ruler=%.3f  army_mult=%.3f  final=%.3f",
            uid, base_chance, modifier, ruler_steal_bonus, multiplier, chance,
        )
        attacker_chances.append((uid, chance))
        steal_chances[uid] = round(chance, 4)
        army_multipliers[uid] = round(multiplier, 4)

    stolen: list[tuple[str, int]] = []

    retention_secs = victim.get_effect("artifact_retention_time", 0.0) if svc.empire_service else 0.0

    for artifact in list(victim.artifacts):
        if retention_secs > 0:
            acquired_str = victim.artifact_acquired_at.get(artifact, "")
            if acquired_str:
                try:
                    import datetime as _dt
                    acquired_dt = _dt.datetime.fromisoformat(acquired_str)
                    age_secs = (_dt.datetime.now(_dt.timezone.utc) - acquired_dt).total_seconds()
                    if age_secs < retention_secs:
                        log.info(
                            "[LOOT] Artifact protected by retention: %s  victim uid=%d  age=%.0fs < %.0fs",
                            artifact, victim.uid, age_secs, retention_secs,
                        )
                        continue
                except Exception:
                    pass

        for uid, chance in attacker_chances:
            roll = _random.random()
            if roll < chance:
                thief_empire = svc.empire_service.get(uid) if svc.empire_service else None
                if thief_empire is None:
                    continue
                victim.artifacts.remove(artifact)
                victim.artifact_acquired_at.pop(artifact, None)
                thief_empire.artifacts.append(artifact)
                import datetime as _dt
                thief_empire.artifact_acquired_at[artifact] = _dt.datetime.now(_dt.timezone.utc).isoformat()
                log.info(
                    "[LOOT] Artifact stolen: %s  thief uid=%d  victim uid=%d  roll=%.3f < chance=%.2f (attacker_won=%s)",
                    artifact, uid, victim.uid, roll, chance, attacker_won,
                )
                svc.empire_service.recalculate_effects(victim)
                svc.empire_service.recalculate_effects(thief_empire)
                stolen.append((artifact, uid))
                break  # artifact claimed — move on to next artifact
            else:
                log.info(
                    "[LOOT] Artifact steal failed: %s  uid=%d  roll=%.3f >= chance=%.2f (attacker_won=%s)",
                    artifact, uid, roll, chance, attacker_won,
                )

    return stolen, steal_chances, army_multipliers



def _apply_life_restore(battle: "BattleState", svc: Any) -> float:
    """Restore the defender's life after a battle and return the amount restored.

    Runs for every outcome, because `_compute_and_apply_loot` is skipped when the
    defender wins cleanly. The base restore from game.yaml applies only after a
    defeat. Effects add on top: restore_life_after_loss_offset after a defeat,
    restore_life_after_win_offset after a successful defense. Capped at max_life.
    """
    from gameserver.util.effects import RESTORE_LIFE_AFTER_LOSS_OFFSET, RESTORE_LIFE_AFTER_WIN_OFFSET
    defender = battle.defender
    if defender is None or battle.defender_won is None:
        return 0.0
    cfg = svc.game_config
    if battle.defender_won:
        base_restore = 0.0
        effect_key = RESTORE_LIFE_AFTER_WIN_OFFSET
    else:
        base_restore = getattr(cfg, "restore_life_after_loss_offset", 1.0) if cfg else 1.0
        effect_key = RESTORE_LIFE_AFTER_LOSS_OFFSET
    effect_restore = defender.effects.get(effect_key, 0.0)
    total_restore = base_restore + effect_restore
    current_life = defender.resources.get("life", 0.0)
    max_life = getattr(defender, "max_life", 10.0)
    life_restored = min(total_restore, max(0.0, max_life - current_life))
    if life_restored > 0:
        defender.resources["life"] = current_life + life_restored
        log.info("[LOOT] Life restored to uid=%d: %.2f (base=%.1f + effect=%.1f)",
                 defender.uid, life_restored, base_restore, effect_restore)
    return life_restored


def _compute_and_apply_loot(
    battle: "BattleState", svc: Any, penalized_uids: "set[int] | None" = None,
    attacker_won: bool = True,
) -> dict[str, Any]:
    """Compute and apply loot on defender loss. Returns loot dict.

    Knowledge and culture are split equally among all human winner UIDs.
    `penalized_uids` (anti-farming protection) each take a reduced culture
    share — see models/battle.py's farming_attacker_uids docstring.

    Knowledge is only stolen on a full attacker win (`attacker_won=True`).
    Culture is stolen whenever the defender lost lives, even on a lost
    attack (`attacker_won=False` with `battle.critters_reached > 0`) —
    the two loot types are intentionally asymmetric here.
    """
    penalized_uids = penalized_uids or set()
    import random as _random
    from gameserver.engine.ai_service import AI_UID as _AI_UID

    defender = battle.defender
    if not defender:
        return {}

    human_uids = [uid for uid in battle.attacker_uids if uid != _AI_UID]
    ai_uids = [uid for uid in battle.attacker_uids if uid == _AI_UID]
    winners = human_uids  # all participants are considered winners when defender_won==False
    n_winners = len(winners) if winners else 1

    cfg = svc.game_config
    items = svc.upgrade_provider.items if svc.upgrade_provider else {}
    loot: dict[str, Any] = {"knowledge": None, "culture": 0.0, "artifact": None, "life_restored": 0.0,
                             "per_attacker": {}}

    # --- Knowledge steal ---
    # Select the in-progress item with most progress (effort - remaining).
    # Human: prefer that item only if attacker still needs it; otherwise fall back
    #        to the highest-progress item the attacker still needs.
    # AI: always takes the highest-progress item.
    # Completed research (remaining <= 0) is protected — never stealable.
    # Defender always loses progress (selected item is always in-progress by definition).
    _first_human = svc.empire_service.get(winners[0]) if winners and svc.empire_service else None
    _is_ai_only = not winners and bool(ai_uids)

    active = [
        (iid, rem) for iid, rem in defender.knowledge.items()
        if rem > 0 and items.get(iid)
    ]

    def _by_progress(iid_rem: tuple[str, float]) -> float:
        iid, rem = iid_rem
        return float(items[iid].effort if items.get(iid) else 0.0) - rem

    if not attacker_won:
        # Research is only stolen on a full attacker win — unlike culture, a
        # partial siege (some critters reached but the defender still won)
        # never costs the defender any research progress.
        chosen_iid = None
    elif _is_ai_only:
        chosen_iid = max(active, key=_by_progress)[0] if active else None
    elif _first_human and active:
        best_iid = max(active, key=_by_progress)[0]
        if _first_human.knowledge.get(best_iid, 1.0) > 0.0:
            # Attacker still needs the best item — take it
            chosen_iid = best_iid
        else:
            # Attacker already has the best item — pick highest-progress item they still need
            needs = [(iid, rem) for iid, rem in active if _first_human.knowledge.get(iid, 1.0) > 0.0]
            chosen_iid = max(needs, key=_by_progress)[0] if needs else None
    else:
        chosen_iid = None

    if chosen_iid:
        item = items.get(chosen_iid)
        effort = item.effort if item else 0.0
        min_pct = getattr(cfg, "min_lose_knowledge", 0.03) if cfg else 0.03
        max_pct = getattr(cfg, "max_lose_knowledge", 0.15) if cfg else 0.15
        pct = _random.uniform(min_pct, max_pct)
        current_remaining = defender.knowledge.get(chosen_iid, 0.0)
        already_researched = max(0.0, effort - current_remaining)
        total_gain = already_researched * pct
        per_winner_gain = total_gain / n_winners

        if not _is_ai_only:
            for uid in winners:
                w_emp = svc.empire_service.get(uid) if svc.empire_service else None
                if w_emp is None:
                    continue
                w_was_in_progress = w_emp.knowledge.get(chosen_iid, 0.0) > 0.0
                w_remaining = w_emp.knowledge.get(chosen_iid, effort)
                w_new_remaining = max(0.0, w_remaining - per_winner_gain)
                if w_was_in_progress and w_new_remaining <= 0.0 and svc.empire_service is not None:
                    # Stolen progress can finish a winner's in-progress research even
                    # when it isn't their actively-queued item — completion must still
                    # run so gold_lump_sum_after_research (Maja's Scholar's Bounty) and
                    # ItemCompleted fire, matching the normal per-tick completion path.
                    if w_emp.research_queue == chosen_iid:
                        w_emp.research_queue = None
                    svc.empire_service.complete_knowledge(w_emp, chosen_iid)
                else:
                    w_emp.knowledge[chosen_iid] = w_new_remaining

        defender.knowledge[chosen_iid] = min(effort, current_remaining + total_gain)
        loot["knowledge"] = {
            "iid": chosen_iid,
            "name": item.name if item else chosen_iid,
            "pct": round(pct * 100, 1),
            "amount": round(total_gain, 1),
            "per_winner": round(per_winner_gain, 1),
        }
        log.info(
            "[LOOT] Knowledge stolen from uid=%d: %s (%.1f%% of effort %.0f = %.1f, %.1f per winner x%d)",
            defender.uid, chosen_iid, pct * 100, effort, total_gain, per_winner_gain, n_winners,
        )
        if defender.research_queue is not None:
            upgrades = svc.upgrade_provider
            if upgrades is not None:
                completed: set[str] = set()
                for k, v in defender.buildings.items():
                    if v <= 0:
                        completed.add(k)
                for k, v in defender.knowledge.items():
                    if v <= 0:
                        completed.add(k)
                completed.update(defender.artifacts)
                if not upgrades.check_requirements(defender.research_queue, completed):
                    log.info(
                        "[LOOT] Pausing research %s for uid=%d: requirements no longer met after knowledge steal",
                        defender.research_queue, defender.uid,
                    )
                    defender.research_queue = None
                if defender.build_queue is not None and not upgrades.check_requirements(defender.build_queue, completed):
                    log.info(
                        "[LOOT] Cancelling build %s for uid=%d: requirements no longer met after knowledge steal",
                        defender.build_queue, defender.uid,
                    )
                    defender.build_queue = None

    # --- Culture steal ---
    # Formula:
    #   base   = uniform(min_c, max_c) * culture_pool
    #   scaled = base * (life_lost / max_life)   — proportional to life damage dealt
    #   if attacker won:    × 2
    #   if attacker era > defender era:  × 0.5  (per attacker)
    from gameserver.util.eras import ERA_ORDER as _ERA_ORDER
    defender_era = svc.empire_service.get_current_era(defender) if svc.empire_service else _ERA_ORDER[0]
    defender_era_idx = _ERA_ORDER.index(defender_era) if defender_era in _ERA_ORDER else 0
    culture_pool = float(defender.resources.get("culture", 0.0))
    life_lost = float(battle.defender_losses.get("life", 0.0))
    life_ratio = min(1.0, life_lost / max(1.0, float(defender.max_life)))

    from gameserver.engine.ai_service import AI_UID as _AI_UID_C
    _is_ai_attack = _AI_UID_C in battle.attacker_uids
    attacker_won = not battle.defender_won

    if (winners or _is_ai_attack) and life_ratio > 0:
        min_c = getattr(cfg, "min_lose_culture", 0.01) if cfg else 0.01
        max_c = getattr(cfg, "max_lose_culture", 0.05) if cfg else 0.05
        pct_culture = _random.uniform(min_c, max_c)
        ai_modifier = float(getattr(cfg, "ai_culture_steal_modifier", 1.0)) if cfg else 1.0
        win_multiplier = 2.0 if attacker_won else 1.0
        base_stolen = culture_pool * pct_culture * life_ratio * win_multiplier
        if _is_ai_attack and not winners:
            base_stolen *= ai_modifier
        total_culture_stolen = min(base_stolen, culture_pool)
        log.info(
            "[LOOT] Culture calc uid=%d: pool=%.1f pct=%.3f life_ratio=%.2f win_mult=%.1f → base=%.1f",
            defender.uid, culture_pool, pct_culture, life_ratio, win_multiplier, total_culture_stolen,
        )
    else:
        total_culture_stolen = 0.0
        pct_culture = 0.0

    if total_culture_stolen > 0.01:
        payout_total = 0.0
        if winners:
            base_per_winner = total_culture_stolen / n_winners
            for uid in winners:
                w_emp = svc.empire_service.get(uid) if svc.empire_service else None
                if w_emp is None:
                    continue
                attacker_era = svc.empire_service.get_current_era(w_emp)
                attacker_era_idx = _ERA_ORDER.index(attacker_era) if attacker_era in _ERA_ORDER else 0
                era_penalty = attacker_era_idx > defender_era_idx
                antifarm_penalty = uid in penalized_uids
                antifarm_mult = getattr(cfg, "anti_farm_culture_multiplier", 0.33) if antifarm_penalty else 1.0
                payout = round(base_per_winner * (0.5 if era_penalty else 1.0) * antifarm_mult, 2)
                w_emp.resources["culture"] = w_emp.resources.get("culture", 0.0) + payout
                payout_total += payout
                loot["per_attacker"].setdefault(uid, {})["culture"] = payout
                if era_penalty:
                    loot["per_attacker"][uid]["culture_era_penalty"] = True
                    loot["per_attacker"][uid]["culture_era_penalty_lost"] = round(base_per_winner - payout, 2)
                if antifarm_penalty:
                    loot["per_attacker"][uid]["antifarm_penalty"] = True
                battle.attacker_gains.setdefault(uid, {})
                battle.attacker_gains[uid]["culture"] = battle.attacker_gains[uid].get("culture", 0.0) + payout
                if era_penalty:
                    battle.attacker_gains[uid]["culture_era_penalty"] = True
                    battle.attacker_gains[uid]["culture_era_penalty_lost"] = round(base_per_winner - payout, 2)
                if antifarm_penalty:
                    battle.attacker_gains[uid]["antifarm_penalty"] = True
            log.info(
                "[LOOT] Culture stolen from uid=%d: %.1f (pct=%.2f%% life_ratio=%.2f %d winners)",
                defender.uid, payout_total, pct_culture * 100, life_ratio, n_winners,
            )
        else:
            payout_total = round(total_culture_stolen, 2)
            log.info("[LOOT] Culture stolen from uid=%d by AI: %.1f", defender.uid, payout_total)
        defender.resources["culture"] = max(0.0, culture_pool - payout_total)
        battle.defender_losses["culture"] = battle.defender_losses.get("culture", 0.0) + payout_total
        loot["culture"] = loot.get("culture", 0.0) + payout_total

    # --- Gold steal ---
    # Two independent sources, both taken from the same defender gold pool:
    #   gold_steal_ratio (only on a full attacker win): each human winner takes
    #     their ratio of the pool, split by n_winners like culture.
    #   gold_steal_ratio_ruler_reached (any battle result): the owner of the ruler
    #     critter that reached the castle takes their ratio of the pool, no split.
    gold_pool = float(defender.resources.get("gold", 0.0))
    gold_total = 0.0

    def _credit_gold(uid: int, gold_stolen: float) -> None:
        nonlocal gold_total
        emp = svc.empire_service.get(uid) if svc.empire_service else None
        if emp is None:
            return
        emp.resources["gold"] = emp.resources.get("gold", 0.0) + gold_stolen
        gold_total += gold_stolen
        per_atk = loot["per_attacker"].setdefault(uid, {})
        per_atk["gold"] = per_atk.get("gold", 0.0) + gold_stolen
        battle.attacker_gains.setdefault(uid, {})
        battle.attacker_gains[uid]["gold"] = battle.attacker_gains[uid].get("gold", 0.0) + gold_stolen

    if attacker_won and winners:
        for uid in winners:
            w_emp = svc.empire_service.get(uid) if svc.empire_service else None
            if w_emp is None:
                continue
            ratio = float(w_emp.effects.get(fx.GOLD_STEAL_RATIO, 0.0))
            if ratio <= 0:
                continue
            gold_stolen = round(min(gold_pool * ratio / n_winners, gold_pool - gold_total), 2)
            if gold_stolen <= 0.01:
                continue
            _credit_gold(uid, gold_stolen)

    ruler_uid = int(getattr(battle, "ruler_reached_uid", 0)) if getattr(battle, "ruler_reached_goal", False) else 0
    if ruler_uid:
        r_emp = svc.empire_service.get(ruler_uid) if svc.empire_service else None
        ratio = float(r_emp.effects.get(fx.GOLD_STEAL_RATIO_RULER_REACHED, 0.0)) if r_emp is not None else 0.0
        if ratio > 0:
            gold_stolen = round(min(gold_pool * ratio, gold_pool - gold_total), 2)
            if gold_stolen > 0.01:
                _credit_gold(ruler_uid, gold_stolen)

    if gold_total > 0:
        defender.resources["gold"] = max(0.0, gold_pool - gold_total)
        battle.defender_losses["gold"] = battle.defender_losses.get("gold", 0.0) + gold_total
        loot["gold"] = round(gold_total, 2)
        log.info("[LOOT] Gold stolen from uid=%d: %.1f (pool=%.1f, %d winners, ruler_uid=%d)",
                 defender.uid, gold_total, gold_pool, n_winners, ruler_uid)

    life_restored = _apply_life_restore(battle, svc)
    if life_restored > 0:
        loot["life_restored"] = round(life_restored, 2)
    return loot


def _create_item_completed_handler() -> Callable[..., Any]:
    """Push an item_completed message to the owning player when a build/research finishes."""
    async def _async_item_completed(event: "ItemCompleted") -> None:
        svc = _svc()
        if svc.server:
            await svc.server.send_to(event.empire_uid, {"type": "item_completed", "iid": event.iid})
            log.debug("[push] item_completed iid=%s uid=%d", event.iid, event.empire_uid)

    def _on_item_completed(event: "ItemCompleted") -> None:
        asyncio.create_task(_async_item_completed(event))

    return _on_item_completed


def _create_attack_phase_handler() -> Callable[..., Any]:
    """Create a handler for AttackPhaseChanged events."""
    async def _async_phase_changed(event: "AttackPhaseChanged") -> None:
        svc = _svc()
        attacker_uid = event.attacker_uid
        defender_uid = event.defender_uid

        push_msg = {
            "type": "attack_phase_changed",
            "attack_id": event.attack_id,
            "attacker_uid": event.attacker_uid,
            "defender_uid": event.defender_uid,
            "army_aid": event.army_aid,
            "new_phase": event.new_phase,
        }

        # Spy in_siege: add fake wave info so the defender's preview looks plausible
        if event.new_phase == "in_siege" and svc.attack_service:
            _atk = svc.attack_service.get(event.attack_id)
            if _atk and _atk.is_spy and _atk.fake_wave_info:
                push_msg["wave_info"] = _atk.fake_wave_info

        if svc.server:
            await svc.server.send_to(attacker_uid, push_msg)
            await svc.server.send_to(defender_uid, push_msg)
            log.debug("[push] Sent attack_phase_changed: id=%d phase=%s to uids=%d,%d",
                      event.attack_id, event.new_phase, attacker_uid, defender_uid)

        if event.new_phase == "in_siege" and svc.database:
            from gameserver.util.push_service import notify_siege_started, notify_under_siege
            attacker_empire = svc.empire_service.get(attacker_uid)
            defender_empire = svc.empire_service.get(defender_uid)
            attacker_name = attacker_empire.name if attacker_empire else "Someone"
            defender_name = defender_empire.name if defender_empire else "your target"
            asyncio.ensure_future(notify_siege_started(svc.database, attacker_uid, defender_name))
            asyncio.ensure_future(notify_under_siege(svc.database, defender_uid, attacker_name))

        attack = None
        for a in svc.attack_service.get_all_attacks():
            if a.attack_id == event.attack_id:
                attack = a
                break
        if attack and hasattr(attack, "_observers") and attack._observers:
            from gameserver.network.handlers.battle import _send_battle_state_to_observer
            for observer_uid in list(attack._observers):
                try:
                    await _send_battle_state_to_observer(attack, observer_uid)
                except Exception as exc:
                    log.exception("Failed to push battle_status on phase change to uid=%d: %s",
                                  observer_uid, exc)

    def _on_attack_phase_changed(event: "AttackPhaseChanged") -> None:
        asyncio.create_task(_async_phase_changed(event))

    return _on_attack_phase_changed


def _create_spy_arrived_handler() -> Callable[..., Any]:
    """Create a handler for SpyArrived events."""
    async def _async_spy_arrived(event: "SpyArrived") -> None:
        svc = _svc()
        attacker_uid = event.attacker_uid
        defender_uid = event.defender_uid

        defender = svc.empire_service.get(defender_uid)
        attacker_empire = svc.empire_service.get(attacker_uid)
        if defender is None or attacker_empire is None:
            log.warning("[spy] Empire not found: attacker=%d defender=%d", attacker_uid, defender_uid)
            return

        svc.empire_service.recalculate_effects(defender)
        svc.empire_service.recalculate_effects(attacker_empire)

        from gameserver.network.handlers.military import _build_spy_report
        report_text, report_data = _build_spy_report(defender, svc, attacker=attacker_empire)

        if svc.database:
            await svc.database.save_spy_report(attacker_uid, defender_uid, defender.name, report_data)

        siege_duration = (
            svc.attack_service._calculate_siege_duration(attacker_uid, defender_uid)
            if svc.attack_service else None
        )

        finished_msg = {
            "type": "attack_phase_changed",
            "attack_id": event.attack_id,
            "attacker_uid": attacker_uid,
            "defender_uid": defender_uid,
            "army_aid": event.army_aid,
            "new_phase": "finished",
        }
        if svc.server:
            await svc.server.send_to(defender_uid, finished_msg)
            await svc.server.send_to(attacker_uid, {
                "type": "spy_report",
                "attack_id": event.attack_id,
                "defender_uid": defender_uid,
                "defender_name": defender.name,
                **report_data,
            })

        if siege_duration is not None:
            h = int(siege_duration // 3600)
            m = int((siege_duration % 3600) // 60)
            s = int(siege_duration % 60)
            parts = ([f"{h}h"] if h else []) + ([f"{m}m"] if m else []) + ([f"{s}s"] if s or (not h and not m) else [])
            siege_str = " ".join(parts)
            first_sep = report_text.find("─" * 32)
            if first_sep != -1:
                report_text = (
                    report_text[:first_sep + 32]
                    + f"\n  ⚔ Siege time: {siege_str}"
                    + report_text[first_sep + 32:]
                )
        inbox_body = report_text
        await svc.database.send_message(from_uid=0, to_uid=attacker_uid, body=inbox_body)
        log.info("[spy] Report sent: attacker=%d defender=%d era=%s",
                 attacker_uid, defender_uid, report_data.get("era", "?"))

    def _on_spy_arrived(event: "SpyArrived") -> None:
        asyncio.create_task(_async_spy_arrived(event))

    return _on_spy_arrived


def _create_battle_observer_broadcast_handler() -> Callable[..., Any]:
    """Create a handler for BattleObserverBroadcast events."""
    async def _async_broadcast_to_observers(event: "BattleObserverBroadcast") -> None:
        svc = _svc()
        attack = None
        for a in svc.attack_service.get_all_attacks():
            if a.attack_id == event.attack_id:
                attack = a
                break
        if not attack or not getattr(attack, "_observers", None):
            return
        from gameserver.network.handlers.battle import _send_battle_state_to_observer
        for observer_uid in list(attack._observers):
            try:
                await _send_battle_state_to_observer(attack, observer_uid)
            except Exception as e:
                log.exception("Failed to send battle status to observer %d: %s", observer_uid, e)

    def _on_battle_observer_broadcast(event: "BattleObserverBroadcast") -> None:
        asyncio.create_task(_async_broadcast_to_observers(event))

    return _on_battle_observer_broadcast


def _abort_battle_setup(attack_id: int, army: Any = None) -> None:
    """Mark an attack FINISHED when battle creation fails."""
    from gameserver.models.attack import AttackPhase
    svc = _svc()
    attack = svc.attack_service.get(attack_id)
    if attack:
        attack.phase = AttackPhase.FINISHED
        log.warning(
            "[battle:abort] attack_id=%d marked FINISHED because battle setup failed",
            attack_id,
        )
    if army is not None:
        for wave in army.waves:
            wave.num_critters_spawned = 0
            wave.next_critter_ms = 0
        log.info("[battle:abort] army waves reset for attack_id=%d", attack_id)


def _create_battle_start_handler() -> Callable[..., Any]:
    """Create a handler for BattleStartRequested events."""

    # Per-defender lock to prevent two simultaneous start requests from creating duplicate battles
    _defender_locks: dict[int, asyncio.Lock] = {}

    async def _async_create_battle(event: "BattleStartRequested") -> None:
        from gameserver.engine.battle_service import BattleService
        from gameserver.models.battle import BattleState
        import gameserver.network.handlers._core as _core_mod

        svc = _svc()
        attacker_uid = event.attacker_uid
        defender_uid = event.defender_uid
        army_aid = event.army_aid
        attack_id = event.attack_id

        log.info("[battle:start_requested] attack_id=%d attacker=%d defender=%d army=%d",
                 attack_id, attacker_uid, defender_uid, army_aid)

        # Resolve attacker empire + army first (before acquiring lock)
        attacker_empire = svc.empire_service.get(attacker_uid)
        if attacker_empire is None:
            log.error("[battle:start_requested] FAIL: attacker %d not found", attacker_uid)
            _abort_battle_setup(attack_id)
            return

        attacking_army = None
        for army in attacker_empire.armies:
            if army.aid == army_aid:
                attacking_army = army
                break

        if attacking_army is None:
            log.error("[battle:start_requested] FAIL: army %d not found for attacker %d",
                      army_aid, attacker_uid)
            _abort_battle_setup(attack_id)
            return

        if defender_uid not in _defender_locks:
            _defender_locks[defender_uid] = asyncio.Lock()
        lock = _defender_locks[defender_uid]

        async with lock:
            # --- JOIN PATH: existing battle for this defender ---
            existing = _get_active_battles().get(defender_uid)
            if existing is not None and not existing.is_finished:
                if attack_id in existing.attack_ids:
                    log.warning(
                        "[battle:join] attack_id=%d already in battle %d — ignoring duplicate start",
                        attack_id, existing.bid,
                    )
                    return

                log.info("[battle:join] attacker uid=%d (attack_id=%d) joining existing battle %d for defender %d",
                         attacker_uid, attack_id, existing.bid, defender_uid)

                if attacker_uid not in existing.attacker_uids:
                    existing.attacker_uids.append(attacker_uid)
                existing.attack_ids.append(attack_id)
                existing.armies[attack_id] = attacking_army
                existing.attacker_gains.setdefault(attacker_uid, {})
                existing.observer_uids.add(attacker_uid)

                _initial_delay_ms = svc.game_config.initial_wave_delay_ms
                defender_empire_j = svc.empire_service.get(defender_uid) if svc.empire_service else None
                _wave_delay_offset_ms = (
                    defender_empire_j.get_effect(fx.WAVE_DELAY_OFFSET, 0.0)
                    if defender_empire_j else 0.0
                )
                for _i, _wave in enumerate(attacking_army.waves):
                    _wave.next_critter_ms = int(_i * (_initial_delay_ms + _wave_delay_offset_ms))
                    _wave.num_critters_spawned = 0

                # Send the existing battle setup to the new attacker
                tiles = defender_empire_j.hex_map if defender_empire_j else {}
                setup_msg = {
                    "type": "battle_setup",
                    "bid": existing.bid,
                    "replay_key": existing.recorder.replay_key if existing.recorder else "",
                    "defender_uid": defender_uid,
                    "attacker_uid": attacker_uid,
                    "attacker_uids": list(existing.attacker_uids),
                    "defender_name": existing.defender.name if existing.defender else "",
                    "attacker_name": attacker_empire.name,
                    "attacker_army_name": attacking_army.name,
                    "tiles": tiles,
                    "structures": [
                        {"sid": s.sid, "iid": s.iid, "q": s.position.q, "r": s.position.r,
                         "damage": s.damage, "range": s.range, "select": s.select,
                         "shot": s.shot, "shot_scale": s.shot_scale, "shot_arc": s.shot_arc}
                        for s in existing.structures.values()
                    ],
                    "shots": svc.shot_catalog,
                    "path": [{"q": h.q, "r": h.r} for h in existing.critter_path],
                }
                if svc.server:
                    await svc.server.send_to(attacker_uid, setup_msg)

                # Notify existing observers that a new attacker joined
                joined_msg = {
                    "type": "battle_joined",
                    "bid": existing.bid,
                    "attacker_uid": attacker_uid,
                    "attacker_name": attacker_empire.name,
                    "army_name": attacking_army.name,
                    "attacker_uids": list(existing.attacker_uids),
                }
                if svc.server:
                    for obs_uid in list(existing.observer_uids):
                        if obs_uid != attacker_uid:
                            await svc.server.send_to(obs_uid, joined_msg)

                log.info("[battle:join] SUCCESS: attacker %d joined battle %d", attacker_uid, existing.bid)
                return

            # --- NEW BATTLE PATH ---
            defender_empire = svc.empire_service.get(defender_uid)
            if defender_empire is None:
                log.error("[battle:start_requested] FAIL: defender %d not found", defender_uid)
                _abort_battle_setup(attack_id, attacking_army)
                return

            if not defender_empire.hex_map:
                log.error("[battle:start_requested] FAIL: defender %d has no map", defender_uid)
                _abort_battle_setup(attack_id, attacking_army)
                return

            from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
            tiles = defender_empire.hex_map
            critter_path = find_path_from_spawn_to_castle(tiles)

            if not critter_path:
                log.error("[battle:start_requested] FAIL: defender %d map has no valid path", defender_uid)
                _abort_battle_setup(attack_id, attacking_army)
                return

            structures_dict: dict[int, Any] = {}

            from gameserver.models.structure import structure_from_item
            from gameserver.models.hex import HexCoord
            structure_sid = 1
            items_dict = svc.upgrade_provider.items if svc.upgrade_provider else {}
            for tile_key, tile_val in tiles.items():
                tile_type = _tile_type(tile_val)
                if tile_type not in NON_TOWER_TILE_TYPES:
                    item = items_dict.get(tile_type)
                    if item:
                        q, r = map(int, tile_key.split(","))
                        structure = structure_from_item(
                            sid=structure_sid, iid=tile_type, position=HexCoord(q, r),
                            item=item, select_override=_tile_select(tile_val, getattr(item, "select", "first")),
                        )
                        structures_dict[structure_sid] = structure
                        structure_sid += 1
                        log.debug("[battle:start_requested] Loaded structure sid=%d iid=%s at (%d,%d)",
                                  structure.sid, structure.iid, q, r)

            bid = _core_mod._next_bid
            _core_mod._next_bid += 1

            existing_observers: set[int] = set()
            attack_obj = svc.attack_service.get(attack_id)
            if attack_obj and hasattr(attack_obj, "_observers"):
                existing_observers = set(attack_obj._observers)

            from gameserver.persistence.replay import ReplayRecorder
            replay_rec = ReplayRecorder(
                bid=bid, defender_uid=defender_uid,
                attacker_uid=attacker_uid,
                attacker_uids=[attacker_uid],
            )

            # Anti-farming protection: decided once, here, at battle creation —
            # gates both the live 3x defender gold bonus (battle_service.py) and
            # the attacker-side culture/ruler-XP penalty applied at battle end.
            from gameserver.engine.ai_service import AI_UID as _AI_UID_FARM
            farming_attacker_uids: set[int] = set()
            if defender_uid != _AI_UID_FARM and attacker_uid != _AI_UID_FARM:
                _threshold = getattr(svc.game_config, "anti_farm_win_threshold", 4)
                _window_s = int(getattr(svc.game_config, "anti_farm_window_hours", 24.0) * 3600)
                _now_ts = int(time.time())
                _prior_wins = await svc.database.count_recent_attacker_wins(
                    attacker_uid, defender_uid, _now_ts - _window_s,
                )
                if _prior_wins >= _threshold:
                    farming_attacker_uids.add(attacker_uid)
                    log.info(
                        "[anti_farm] attacker uid=%d has %d wins vs defender uid=%d in last %dh — protection active",
                        attacker_uid, _prior_wins, defender_uid, _window_s // 3600,
                    )

            battle = BattleState(
                bid=bid,
                attacker_uids=[attacker_uid],
                attack_ids=[attack_id],
                armies={attack_id: attacking_army},
                attacker_gains={attacker_uid: {}},
                farming_attacker_uids=farming_attacker_uids,
                defender=defender_empire,
                structures=structures_dict,
                observer_uids={attacker_uid, defender_uid} | existing_observers,
                critter_path=critter_path,
                replay_key=replay_rec.replay_key,
                recorder=replay_rec,
            )
            _get_active_battles()[defender_uid] = battle

            assert battle.recorder is not None
            log.info("[battle:start_requested] SUCCESS: battle %d created (attacker=%d, defender=%d)",
                     bid, attacker_uid, defender_uid)

            from gameserver.engine.battle_service import _shot_visual_type
            setup_msg = {
                "type": "battle_setup",
                "bid": bid,
                "replay_key": battle.recorder.replay_key,
                "defender_uid": defender_uid,
                "attacker_uid": attacker_uid,
                "attacker_uids": [attacker_uid],
                "defender_name": defender_empire.name if defender_empire else "",
                "defender_max_life": defender_empire.max_life if defender_empire else 10,
                "attacker_name": attacker_empire.name if attacker_empire else "",
                "attacker_army_name": attacking_army.name if attacking_army else "",
                "tiles": tiles,
                "structures": [
                    {"sid": s.sid, "iid": s.iid, "q": s.position.q, "r": s.position.r,
                     "damage": s.damage, "range": s.range, "select": s.select,
                     "shot_type": _shot_visual_type(s.effects),
                     "shot_sprite": s.shot_sprite, "shot_sprite_scale": s.shot_sprite_scale,
                     "projectile_y_offset": s.projectile_y_offset,
                     "shot": s.shot, "shot_scale": s.shot_scale, "shot_arc": s.shot_arc}
                    for s in structures_dict.values()
                ],
                "shots": svc.shot_catalog,
                "path": [{"q": h.q, "r": h.r} for h in critter_path],
            }

            if svc.server:
                await svc.server.send_to(attacker_uid, setup_msg)
                await svc.server.send_to(defender_uid, setup_msg)

            if svc.database:
                from gameserver.util.push_service import notify_under_siege
                atk_display = attacker_empire.name if attacker_empire else "Someone"
                asyncio.ensure_future(notify_under_siege(svc.database, defender_uid, atk_display))

            battle.recorder.record(0, setup_msg)  # recorder asserted non-None above

            _initial_delay_ms = svc.game_config.initial_wave_delay_ms
            _wave_delay_offset_ms = (
                defender_empire.get_effect(fx.WAVE_DELAY_OFFSET, 0.0) if defender_empire else 0.0
            )
            for _i, _wave in enumerate(attacking_army.waves):
                _wave.next_critter_ms = int(_i * (_initial_delay_ms + _wave_delay_offset_ms))
                _wave.num_critters_spawned = 0

            items = svc.upgrade_provider.items if svc.upgrade_provider else {}
            battle_svc = BattleService(items=items, gc=svc.empire_service._gc if svc.empire_service else None, rulers=svc.empire_service._rulers if svc.empire_service else {})

            broadcast_interval_ms = 250.0
            if svc.game_config and hasattr(svc.game_config, "broadcast_interval_ms"):
                broadcast_interval_ms = svc.game_config.broadcast_interval_ms

            async def send_fn(uid: int, data: dict[str, Any]) -> bool:
                if svc.server:
                    return bool(await svc.server.send_to(uid, data))
                return False

            asyncio.create_task(_run_battle_task(bid, battle, battle_svc, send_fn, broadcast_interval_ms))

    def sync_handler(event: "BattleStartRequested") -> None:
        asyncio.create_task(_async_create_battle(event))

    return sync_handler


