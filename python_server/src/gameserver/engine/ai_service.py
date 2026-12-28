"""AI service — AI attacks on player empires.

Two things trigger an attack: completing a building or research item (1–4
armies, weighted by the ``chance_triggered_*`` values) and random barbarians
(``barbarians_aggressiveness``). Every army comes from the shared generator
(``ai_generator`` in game.yaml) for the player's current era. Its size is
shifted by the player's persistent AI heat, see :mod:`gameserver.engine.ai_heat`.

Attacks are logged as::

    [AI_ATTACK] SEND  defender=<uid> heat=<n> army=<waves>
    [AI_ATTACK] RESULT defender=<uid> era=<key> result=<AI_WIN|DEFENDER_WIN> heat=<old>→<new>
"""

from __future__ import annotations

import logging
import random
from pathlib import Path
from typing import Any, TYPE_CHECKING

from gameserver.engine import ai_heat

if TYPE_CHECKING:
    from gameserver.engine.attack_service import AttackService
    from gameserver.engine.empire_service import EmpireService
    from gameserver.models.army import Army
    from gameserver.models.battle import BattleState
    from gameserver.models.empire import Empire
    from gameserver.engine.upgrade_provider import UpgradeProvider

log = logging.getLogger(__name__)

# ── Constants ────────────────────────────────────────────────────────────────

AI_UID: int = 0   # Special UID reserved for the AI attacker

_CRITTERS_YAML = Path(__file__).resolve().parents[3] / "config" / "critters.yaml"

from gameserver.util.army_generator import BARBARIAN_NAMES  # noqa: E402


# ── AIService ────────────────────────────────────────────────────────────────

class AIService:
    """AI attacker whose army size follows each player's heat.

    Args:
        upgrade_provider: Item database.
        hardcoded_waves:  ai_waves.yaml entries. Only the admin "send army" tool
            reads them; the game itself never attacks with them.
    """

    def __init__(
        self,
        upgrade_provider: UpgradeProvider,
        game_config: Any = None,
        hardcoded_waves: list[dict[str, Any]] | None = None,
    ) -> None:
        self._upgrades = upgrade_provider
        from gameserver.loaders.game_config_loader import GameConfig as _GC
        self._game_config: _GC = game_config or _GC()
        self._hardcoded_waves: list[dict[str, Any]] = hardcoded_waves or []
        # Barbarian attack ticker
        self._barbarian_elapsed_s: float = 0.0
        self._BARBARIAN_INTERVAL_S: float = 60.0
        self._log_barbarian_mean_times()

    # -- Public API --------------------------------------------------------

    def on_item_completed(
        self,
        empire_uid: int,
        iid: str,
        empire_service: "EmpireService",
        attack_service: "AttackService",
    ) -> None:
        """Called once when an empire completes a building or research item.

        Sends a random number of armies based on the chance_triggered_* weights
        in game.yaml. Items in ai_no_attack_items never trigger an attack.
        """
        empire = empire_service.get(empire_uid)
        if empire is None:
            return

        from gameserver.engine.global_state import is_season_reset_triggered
        if is_season_reset_triggered():
            log.info(
                "[AI_ATTACK] Item '%s' completed for defender=%d — suppressed (season frozen)",
                iid, empire_uid,
            )
            return

        cfg = self._game_config
        if iid.upper() in {x.upper() for x in cfg.ai_no_attack_items}:
            log.info("[AI_ATTACK] Item '%s' completed for defender=%d — suppressed (no-attack item)",
                     iid, empire_uid)
            return

        weights = [
            cfg.chance_triggered_one_army,
            cfg.chance_triggered_two_armies,
            cfg.chance_triggered_three_armies,
            cfg.chance_triggered_four_armies,
        ]
        if sum(weights) == 0:
            return
        army_count = random.choices([1, 2, 3, 4], weights=weights)[0]
        log.info("[AI_ATTACK] Item '%s' completed for defender=%d → %d army attack(s)",
                 iid, empire_uid, army_count)
        # Each army draws its own travel time, see _build_army
        for _ in range(army_count):
            self._attack_player(empire_uid, empire, empire_service, attack_service)

    def on_battle_result(self, battle: BattleState) -> "tuple[int, int] | None":
        """Update the defender's heat after a battle.

        Only battles fought by the AI alone count; a human attacker in the same
        battle would distort the measurement.

        Returns:
            ``(old, new)`` heat, or None if the battle does not count.
        """
        defender = battle.defender
        # Relic armies are far stronger than usual and would distort the heat
        if defender is None or set(battle.attacker_uids) != {AI_UID} or battle.relic_iids():
            return None

        old, new = ai_heat.record_result(
            defender,
            defender_won=battle.defender_won is not False,
            life_lost=float(battle.defender_losses.get("life", 0.0)),
            config=self._game_config,
        )
        log.info(
            "[AI_ATTACK] RESULT defender=%d era=%s result=%s heat=%d→%d",
            defender.uid,
            defender.ai_heat_era or "?",
            "AI_WIN" if battle.defender_won is False else "DEFENDER_WIN",
            old, new,
        )
        return old, new

    def cleanup_inactive_armies(
        self,
        empire_service: "EmpireService",
        attack_service: "AttackService",
    ) -> None:
        """Remove AI armies that have no active (non-FINISHED) attack."""
        from gameserver.models.attack import AttackPhase

        ai_empire = empire_service.get(AI_UID)
        if not ai_empire:
            return

        active_aids = {
            a.army_aid
            for a in attack_service.get_all_attacks()
            if a.attacker_uid == AI_UID and a.phase != AttackPhase.FINISHED
        }
        before = len(ai_empire.armies)
        ai_empire.armies = [a for a in ai_empire.armies if a.aid in active_aids]
        removed = before - len(ai_empire.armies)
        if removed:
            log.info("[AI] Cleaned up %d inactive AI armies", removed)

    # -- Internals ---------------------------------------------------------

    def _send_army(
        self,
        defender_uid: int,
        empire: Empire,
        empire_service: EmpireService,
        attack_service: AttackService,
        army: Army,
        travel_seconds: float | None = None,
    ) -> None:
        """Register *army* with the AI empire and dispatch the attack."""
        from gameserver.models.empire import Empire as EmpireModel

        # Assign globally unique army ID
        army.aid = empire_service.next_army_id()

        ai_empire = empire_service.get(AI_UID)
        if ai_empire is None:
            ai_empire = EmpireModel(uid=AI_UID, name="AI")
            empire_service.register(ai_empire)

        self.cleanup_inactive_armies(empire_service, attack_service)
        ai_empire.armies.append(army)

        log.info(
            "[AI_ATTACK] SEND defender=%d heat=%d army=%s",
            defender_uid,
            empire.ai_heat,
            [(w.iid, w.slots) for w in army.waves],
        )

        travel_s = (
            travel_seconds
            if travel_seconds is not None
            else self._game_config.ai_travel_seconds
        )

        attack = attack_service.start_ai_attack(
            defender_uid=defender_uid,
            army=army,
            travel_seconds=travel_s,
        )
        if isinstance(attack, str):
            log.error("[AI_ATTACK] FAILED to start attack: %s", attack)

    def _attack_player(
        self,
        defender_uid: int,
        empire: Empire,
        empire_service: EmpireService,
        attack_service: AttackService,
        army_name: str | None = None,
        travel_seconds: float | None = None,
    ) -> None:
        """Generate an army scaled to the player's heat and dispatch it."""
        result = self._build_army(empire, empire_service, army_name=army_name)
        if not result:
            log.warning(
                "[AI_ATTACK] No critters available for defender=%d — skipping",
                defender_uid,
            )
            return
        army, travel_s = result
        if travel_seconds is not None:
            travel_s = travel_seconds
        self._send_army(defender_uid=defender_uid, empire=empire,
                        empire_service=empire_service,
                        attack_service=attack_service, army=army,
                        travel_seconds=travel_s)

    def send_relic_army(
        self,
        defender_uid: int,
        empire_service: "EmpireService",
        attack_service: "AttackService",
        relic_iid: str,
        army_name: str,
    ) -> None:
        """Send an army of the defender's era whose last wave is the relic carrier.

        The carrier is a single critter of the next era, or a boss of the own
        era (bosses of the next era are practically unkillable). The escort
        contains no bosses.
        """
        from gameserver.models.army import Army
        from gameserver.util.army_generator import (
            ERA_ORDER_INTERNAL, build_critter_waves, generate_army, parse_boss_iids,
            parse_critter_era_groups, parse_slot_by_iid,
        )

        empire = empire_service.get(defender_uid)
        if empire is None:
            return
        era = empire_service.get_current_era(empire)
        groups = parse_critter_era_groups(_CRITTERS_YAML)
        slot_by_iid = parse_slot_by_iid(_CRITTERS_YAML)
        bosses = parse_boss_iids(_CRITTERS_YAML)
        escort_pools = {key: [i for i in pool if i not in bosses] for key, pool in groups.items()}

        result = generate_army(
            era_internal=era,
            ai_generator_cfg=self._game_config.ai_generator,
            critter_era_groups=escort_pools,
            slot_by_iid=slot_by_iid,
            name=army_name,
            **ai_heat.army_modifiers(empire, self._game_config),
        )

        idx = ERA_ORDER_INTERNAL.index(era)
        next_era = groups[ERA_ORDER_INTERNAL[idx + 1]] if idx + 1 < len(ERA_ORDER_INTERNAL) else []
        candidates = [i for i in next_era if i not in bosses] + [i for i in groups[era] if i in bosses]
        if candidates:
            carrier = random.choice(candidates)
        else:  # last era: its toughest critter
            carrier = max(escort_pools[era], key=lambda i: getattr(self._upgrades.get(i), "health", 0.0))

        waves = build_critter_waves(
            result["waves"] + [{"critter": carrier, "slots": slot_by_iid[carrier]}],
            self._game_config.initial_wave_delay_ms,
        )
        waves[-1].relic_iid = relic_iid

        self._send_army(
            defender_uid=defender_uid, empire=empire,
            empire_service=empire_service, attack_service=attack_service,
            army=Army(aid=0, uid=AI_UID, name=army_name, waves=waves),
            travel_seconds=self._ai_travel_seconds(empire, empire_service),
        )

    def _ai_travel_seconds(self, empire: "Empire", empire_service: "EmpireService") -> float:
        """Draw the travel time of an AI army from ``ai_travel_time`` for the empire's era."""
        era = empire_service.get_current_era(empire)
        low, high = self._game_config.ai_travel_time[era]
        return random.uniform(low, high)

    def _build_army(
        self,
        empire: Empire,
        empire_service: "EmpireService",
        army_name: str | None = None,
    ) -> "tuple[Army, float] | None":
        """Construct a random army for the empire's era using the shared generator."""
        from gameserver.models.army import Army
        from gameserver.util.army_generator import (
            build_critter_waves, generate_army, parse_boss_iids, parse_critter_era_groups, parse_slot_by_iid,
        )

        era = empire_service.get_current_era(empire)

        try:
            critter_era_groups = parse_critter_era_groups(_CRITTERS_YAML)
            slot_by_iid = parse_slot_by_iid(_CRITTERS_YAML)
            boss_iids = parse_boss_iids(_CRITTERS_YAML)
        except (OSError, KeyError, ValueError, TypeError):
            log.exception("Failed to parse critters.yaml for AI wave generation")
            return None

        ai_heat.sync_era(empire, era, self._game_config)
        ai_generator_cfg = self._game_config.ai_generator

        try:
            result = generate_army(
                era_internal=era,
                ai_generator_cfg=ai_generator_cfg,
                critter_era_groups=critter_era_groups,
                slot_by_iid=slot_by_iid,
                name=army_name,
                boss_iids=boss_iids,
                **ai_heat.army_modifiers(empire, self._game_config),
            )
        except ValueError as exc:
            log.warning("[AI_ATTACK] army generation failed: %s", exc)
            return None

        waves = build_critter_waves(
            result["waves"], self._game_config.initial_wave_delay_ms, boss_iids=boss_iids,
        )

        travel_s = self._ai_travel_seconds(empire, empire_service)

        return Army(aid=0, uid=AI_UID, name=result["name"], waves=waves), travel_s

    # -- Barbarian periodic attacks ----------------------------------------

    def _log_barbarian_mean_times(self) -> None:
        """Log the expected mean time between barbarian attacks per era at startup."""
        cfg = self._game_config
        aggr = getattr(cfg, "barbarians_aggressiveness", {}) if cfg else {}
        if not aggr:
            log.info("[BARBARIANS] No aggressiveness config — barbarian attacks disabled")
            return
        log.info("[BARBARIANS] Mean time between attacks per era (interval=%ds):", self._BARBARIAN_INTERVAL_S)
        for era_key, p in aggr.items():
            if p > 0:
                mean_s = self._BARBARIAN_INTERVAL_S / p
                log.info("  %-14s  p=%.2f  →  mean %.0f s  (%.1f min)", era_key, p, mean_s, mean_s / 60)
            else:
                log.info("  %-14s  p=0.00  →  disabled", era_key)

    def tick_barbarians(
        self,
        dt: float,
        empire_service: "EmpireService",
        attack_service: "AttackService",
    ) -> None:
        """Called every game tick. Every 60 s, rolls a Bernoulli trial per player (p from barbarians_aggressiveness). Mean attack interval: ~8–14 h depending on era."""
        self._barbarian_elapsed_s += dt
        if self._barbarian_elapsed_s < self._BARBARIAN_INTERVAL_S:
            return
        self._barbarian_elapsed_s -= self._BARBARIAN_INTERVAL_S

        cfg = self._game_config
        aggr: dict[str, float] = getattr(cfg, "barbarians_aggressiveness", {}) if cfg else {}
        if not aggr:
            return

        from gameserver.engine.global_state import is_season_reset_triggered
        if is_season_reset_triggered():
            return

        for uid, empire in list(empire_service.all_empires.items()):
            if uid == AI_UID:
                continue

            era_key = empire_service.get_current_era(empire)   # lowercase English e.g. "medieval"
            p = aggr.get(era_key, 0.0)

            if p <= 0.0:
                continue

            if random.random() < p:
                name = random.choice(BARBARIAN_NAMES)
                log.info(
                    "[BARBARIANS] '%s' triggered for player=%d era=%s p=%.4f",
                    name, uid, era_key, p,
                )
                self._attack_player(uid, empire, empire_service, attack_service,
                                    army_name=name)

    # -- Legacy stubs (kept for API compatibility) -------------------------

    def get_difficulty_tier(self, effort_level: float) -> str:
        """Return a difficulty tier label for the given effort score."""
        if effort_level < 500:
            return "easy"
        if effort_level < 5_000:
            return "medium"
        if effort_level < 30_000:
            return "hard"
        return "elite"

    def generate_army(self, effort_level: float) -> Army | None:
        """Legacy stub — use trigger_attacks instead."""
        return None
