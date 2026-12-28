"""Relic service — how artifacts enter and leave empires besides PvP theft.

Once any empire has reached Era III, one artifact per ``accounts_per_artifact``
active players is in play. A free artifact marches with an AI army (see
:meth:`AIService.send_relic_army`): the defender wins it by killing the carrier.
Held artifacts are hunted by the same kind of army and are lost if the hunting
carrier gets through. Tuning: ``relics`` in game.yaml.

Which relics are under way is not stored: it follows from the AI armies of the
running attacks.
"""

from __future__ import annotations

import asyncio
import datetime
import logging
import math
import random
import time
from typing import Any, Awaitable, Callable, TYPE_CHECKING

from gameserver.engine.ai_service import AI_UID
from gameserver.engine.global_state import get_relic_state, is_season_reset_triggered
from gameserver.engine.power_service import compute_power
from gameserver.loaders.game_config_loader import RelicConfig
from gameserver.models.attack import AttackPhase
from gameserver.models.items import ItemType
from gameserver.models.relic import FreeRelic
from gameserver.util.eras import ERA_ORDER

if TYPE_CHECKING:
    from gameserver.engine.ai_service import AIService
    from gameserver.engine.attack_service import AttackService
    from gameserver.engine.empire_service import EmpireService
    from gameserver.engine.upgrade_provider import UpgradeProvider
    from gameserver.loaders.game_config_loader import GameConfig
    from gameserver.models.battle import BattleState
    from gameserver.models.empire import Empire

log = logging.getLogger(__name__)

_INTERVAL_S = 60.0


def protection_seconds(empire: "Empire", gc: "GameConfig | None") -> float:
    """How long a newly received artifact cannot be stolen or hunted."""
    relics = getattr(gc, "relics", None)
    grace = relics.grace_hours * 3600 if isinstance(relics, RelicConfig) else 0.0
    return max(grace, empire.get_effect("artifact_retention_time", 0.0))


def _is_protected(empire: "Empire", iid: str, gc: "GameConfig", now: float) -> bool:
    try:
        acquired = datetime.datetime.fromisoformat(empire.artifact_acquired_at.get(iid, ""))
    except (TypeError, ValueError):
        return False
    return now - acquired.timestamp() < protection_seconds(empire, gc)


class RelicService:
    """Sends relic carriers and hunters and applies their outcome.

    Args:
        active_uids: Returns the uids of the recently active players.
    """

    def __init__(
        self,
        upgrade_provider: "UpgradeProvider",
        empire_service: "EmpireService",
        attack_service: "AttackService",
        ai_service: "AIService",
        game_config: "GameConfig",
        active_uids: Callable[[], Awaitable[set[int]]],
        database: Any = None,
    ) -> None:
        self._upgrades = upgrade_provider
        self._empires = empire_service
        self._attacks = attack_service
        self._ai = ai_service
        self._gc = game_config
        self._active_uids = active_uids
        self._database = database
        self._elapsed_s = 0.0
        self._tasks: set[asyncio.Task[Any]] = set()

    def tick(self, dt: float) -> None:
        """Called every game tick; dispatches once per minute."""
        self._elapsed_s += dt
        if self._elapsed_s < _INTERVAL_S:
            return
        self._elapsed_s = 0.0
        self._spawn(self.step())

    async def step(self, now: float | None = None) -> None:
        """Keep enough relics in play and send the due carriers and hunters."""
        if is_season_reset_triggered():
            return
        now = time.time() if now is None else now
        humans = {uid: e for uid, e in self._empires.all_empires.items() if uid != AI_UID}
        state = get_relic_state()
        if not state.active:
            era3 = ERA_ORDER.index("bronze")
            if not any(ERA_ORDER.index(self._empires.get_current_era(e)) >= era3 for e in humans.values()):
                return
            state.active = True
            log.info("[RELIC] Era III reached — relics are now in play")

        active = sorted(set(await self._active_uids()) & set(humans))
        artifacts = [item.iid for item in self._upgrades.get_by_type(ItemType.ARTIFACT)]
        held = {iid: e for e in humans.values() for iid in e.artifacts}
        for iid in [i for i in state.free if i in held or i not in artifacts]:
            del state.free[iid]

        target = min(len(artifacts), math.ceil(len(active) / max(1, self._gc.accounts_per_artifact)))
        unused = [i for i in artifacts if i not in held and i not in state.free]
        missing = min(len(unused), target - len(held) - len(state.free))
        for iid in random.sample(unused, max(0, missing)):
            state.free[iid] = FreeRelic()

        under_way = self._under_way()
        busy = set(under_way.values())
        self._send_carriers(now, humans, active, under_way, busy)
        self._send_hunters(now, held, under_way, busy)

    def _under_way(self) -> dict[str, int]:
        """Relics marching with an army right now: artifact iid → defender uid."""
        ai_empire = self._empires.get(AI_UID)
        if ai_empire is None:
            return {}
        armies = {a.aid: a for a in ai_empire.armies}
        result: dict[str, int] = {}
        for attack in self._attacks.get_all_attacks():
            army = armies.get(attack.army_aid)
            if attack.attacker_uid != AI_UID or attack.phase == AttackPhase.FINISHED or army is None:
                continue
            for wave in army.waves:
                if wave.relic_iid:
                    result[wave.relic_iid] = attack.defender_uid
        return result

    def _send_carriers(
        self, now: float, humans: dict[int, "Empire"], active: list[int],
        under_way: dict[str, int], busy: set[int],
    ) -> None:
        for iid, relic in get_relic_state().free.items():
            if iid in under_way or now < relic.next_spawn_at:
                continue
            candidates = [
                uid for uid in active
                if uid not in busy and not humans[uid].artifacts
                and not (uid == relic.blocked_uid and now < relic.blocked_until)
            ]
            if not candidates:
                continue
            # Weaker empires are picked more often
            weights = [
                1.0 / math.sqrt(max(1.0, compute_power(humans[uid], self._upgrades, gc=self._gc).total))
                for uid in candidates
            ]
            uid = random.choices(candidates, weights=weights)[0]
            busy.add(uid)
            # Also the delay before a retry if this battle never takes place
            relic.next_spawn_at = now + self._gc.relics.retry_delay_hours * 3600
            self._send(uid, iid, "Relic Bearer")

    def _send_hunters(
        self, now: float, held: dict[str, "Empire"], under_way: dict[str, int], busy: set[int],
    ) -> None:
        mean_s = self._gc.relics.hunt_mean_hours * 3600
        if mean_s <= 0:
            return
        for iid, holder in held.items():
            if iid in under_way or holder.uid in busy or _is_protected(holder, iid, self._gc, now):
                continue
            if random.random() < _INTERVAL_S / mean_s:
                busy.add(holder.uid)
                self._send(holder.uid, iid, "Relic Hunter")

    def _send(self, uid: int, iid: str, label: str) -> None:
        log.info("[RELIC] %s for %s → uid=%d", label, iid, uid)
        self._ai.send_relic_army(
            uid, self._empires, self._attacks,
            relic_iid=iid, army_name=f"{label}: {self._name(iid)}",
        )

    def resolve(self, battle: "BattleState", now: float | None = None) -> list[dict[str, Any]]:
        """Apply the fate of every relic carried in a finished battle.

        A carrier that was not killed has escaped, including when the battle
        ended before it spawned. A relic that changed hands since its army set
        out (PvP theft) is left alone.

        Returns:
            One ``{"iid", "uid", "outcome"}`` per relic; outcome is "secured",
            "escaped" (free relic) or "kept", "lost" (hunted relic).
        """
        defender = battle.defender
        if defender is None or defender.uid == AI_UID:
            return []
        now = time.time() if now is None else now
        free = get_relic_state().free
        results: list[dict[str, Any]] = []
        for iid in battle.relic_iids():
            killed = battle.relic_results.get(iid, False)
            holder = next(
                (e for uid, e in self._empires.all_empires.items() if uid != AI_UID and iid in e.artifacts),
                None,
            )
            if holder is defender:
                outcome = "kept" if killed else "lost"
                if not killed:
                    self._take(defender, iid, now)
            elif holder is None and iid in free:
                outcome = "secured" if killed else "escaped"
                if killed:
                    self._grant(defender, iid, now)
                else:
                    self._release(free[iid], defender.uid, now)
            else:
                continue
            log.info("[RELIC] %s %s by uid=%d", iid, outcome, defender.uid)
            results.append({"iid": iid, "uid": defender.uid, "outcome": outcome})
            self._notify(defender.uid, iid, outcome)
        return results

    def _release(self, relic: FreeRelic, uid: int, now: float) -> None:
        relic.next_spawn_at = now + self._gc.relics.retry_delay_hours * 3600
        relic.blocked_uid = uid
        relic.blocked_until = now + self._gc.relics.blocked_hours * 3600

    def _grant(self, empire: "Empire", iid: str, now: float) -> None:
        get_relic_state().free.pop(iid, None)
        empire.artifacts.append(iid)
        empire.artifact_acquired_at[iid] = datetime.datetime.fromtimestamp(
            now, datetime.timezone.utc,
        ).isoformat()
        self._empires.recalculate_effects(empire)
        self._empires._telemetry.artifact_transfer(iid, None, empire.uid, "relic_carrier")
        if self._database is not None:
            self._spawn(self._database.record_artifact_acquired(empire.uid, iid, now))
            self._spawn(self._database.record_empire_stat_max(
                empire.uid, "peak_artifacts_held", len(empire.artifacts),
            ))

    def _take(self, empire: "Empire", iid: str, now: float) -> None:
        empire.artifacts.remove(iid)
        empire.artifact_acquired_at.pop(iid, None)
        relic = get_relic_state().free[iid] = FreeRelic()
        self._release(relic, empire.uid, now)
        self._empires.recalculate_effects(empire)
        self._empires._telemetry.artifact_transfer(iid, empire.uid, None, "relic_hunter")
        if self._database is not None:
            self._spawn(self._database.record_artifact_lost(empire.uid, iid, now))

    def _notify(self, uid: int, iid: str, outcome: str) -> None:
        if self._database is None:
            return
        name = f"**{self._name(iid)}**"
        body = {
            "secured": f"You struck down the relic bearer. {name} is yours now.\n\n"
                       "Guard it well: hunters and rival empires will come for it.",
            "escaped": f"The relic bearer got away with {name} and marches on.",
            "kept": f"You struck down the relic hunter. {name} stays with you.",
            "lost": f"The relic hunter broke through. {name} is gone and on the march again.",
        }[outcome]
        self._spawn(self._database.send_message(from_uid=0, to_uid=uid, body=body))

    def _name(self, iid: str) -> str:
        item = self._upgrades.get(iid)
        return item.name if item and item.name else iid

    def _spawn(self, coro: Any) -> None:
        """Run a coroutine in the background and keep a reference until it is done."""
        task = asyncio.get_running_loop().create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._task_done)

    def _task_done(self, task: "asyncio.Task[Any]") -> None:
        self._tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            log.error("[RELIC] Background task failed", exc_info=task.exception())
