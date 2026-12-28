"""Season telemetry — gameplay-neutral recording of time-stamped facts.

Every hook is synchronous, only appends to a bounded in-memory buffer and never
raises into gameplay. A background task (``run``) writes the buffer to
``telemetry.db``, samples all empires and watches the season phases.
See docs/TELEMETRY.md.
"""

from __future__ import annotations

import asyncio
import bisect
import json
import logging
import math
import os
import shutil
import statistics
import time
from collections import deque
from pathlib import Path
from typing import TYPE_CHECKING, Any, Awaitable, Callable

from gameserver.engine import empire_metrics, global_state
from gameserver.engine.ai_service import AI_UID
from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
from gameserver.persistence.replay import EPIC_SUBDIR
from gameserver.persistence.telemetry_queries import battle_participants, pick_epic
from gameserver.util.eras import ERA_ORDER

if TYPE_CHECKING:
    from gameserver.engine.attack_service import AttackService
    from gameserver.engine.empire_service import EmpireService
    from gameserver.loaders.game_config_loader import GameConfig
    from gameserver.models.army import Army
    from gameserver.models.battle import BattleState
    from gameserver.models.empire import Empire
    from gameserver.persistence.telemetry_store import TelemetryStore

log = logging.getLogger(__name__)

_SYSTEM_UIDS = (0, AI_UID)


class NullTelemetry:
    """Stand-in while telemetry is disabled; every call does nothing."""

    db_path: str | None = None

    def emit(self, *args: Any, **kwargs: Any) -> None:
        pass

    def spend(self, *args: Any, **kwargs: Any) -> None:
        pass

    def gain(self, *args: Any, **kwargs: Any) -> None:
        pass

    def player_joined(self, *args: Any, **kwargs: Any) -> None:
        pass

    def attack_launched(self, *args: Any, **kwargs: Any) -> None:
        pass

    def artifact_transfer(self, *args: Any, **kwargs: Any) -> None:
        pass

    def record_battle(self, *args: Any, **kwargs: Any) -> None:
        pass

    def on_item_completed(self, *args: Any, **kwargs: Any) -> None:
        pass

    async def start(self) -> None:
        pass

    async def run(self) -> None:
        pass

    async def archive(self, *args: Any, **kwargs: Any) -> None:
        pass

    async def vacuum_into(self, *args: Any, **kwargs: Any) -> None:
        pass

    async def close(self) -> None:
        pass

    def status(self) -> dict[str, Any]:
        return {"enabled": False}


class TelemetryService:
    """Records season facts. See the module docstring."""

    def __init__(
        self,
        store: "TelemetryStore",
        game_config: "GameConfig",
        empire_service: "EmpireService",
        attack_service: "AttackService | None" = None,
        online_uids: Callable[[], Awaitable[set[int]]] | None = None,
    ) -> None:
        self._store = store
        self._gc = game_config
        self._cfg = game_config.telemetry
        self._empires = empire_service
        self._attacks = attack_service
        self._online_uids = online_uids
        self._buffer: deque[tuple[str, dict[str, Any]]] = deque()
        self._lock = asyncio.Lock()
        self.dropped = 0
        self.last_flush: float = 0.0

        self._season = 0
        self._archived_season = 0
        self._era_by_uid: dict[int, str] = {}
        self._held: set[tuple[int, str]] = set()
        self._sizes: dict[str, list[float]] = {}
        # uid → [(score, battle_key)] ascending; the provisional epic candidates
        self._candidates: dict[int, list[tuple[float, str]]] = {}
        self._pins: dict[str, set[int]] = {}
        self._pin_paths: dict[str, Path] = {}
        self._phase: tuple[bool, bool] = (False, False)  # (rally ended, wiped)
        self._rally_logged = False
        self._phase_season = 0

    @property
    def db_path(self) -> str:
        return self._store.db_path

    # -- Lifecycle -------------------------------------------------------

    async def start(self) -> None:
        """Connect and rebuild the in-memory caches of the running season."""
        await self._store.connect()
        season = self.current_season()
        self._season = season
        self._phase_season = global_state.get_season_number()
        self._phase = self._phase_flags()
        self._rally_logged = global_state.get_end_criterion_activated() is not None
        for uid, empire in self._empires.all_empires.items():
            if uid not in _SYSTEM_UIDS:
                self._era_by_uid[uid] = self._empires.get_current_era(empire)
        for row in await self._store.fetch_all(
            "SELECT kind, uid, key FROM events WHERE season = ? AND kind IN"
            " ('artifact_gained', 'artifact_lost') ORDER BY ts, id", (season,),
        ):
            if row["kind"] == "artifact_gained":
                self._held.add((row["uid"], row["key"]))
            else:
                self._held.discard((row["uid"], row["key"]))
        replay_dir = self._replay_dir()
        for row in await self._store.fetch_all(
            "SELECT battle_key, replay_key, defender_uid, defender_era, attackers,"
            " tower_value, epic_score FROM battles WHERE season = ? ORDER BY ended_at", (season,),
        ):
            attackers = json.loads(row["attackers"] or "[]")
            size = sum(a.get("army_value", 0.0) for a in attackers) + (row["tower_value"] or 0.0)
            bisect.insort(self._sizes.setdefault(row["defender_era"], []), size)
            path = None
            if row["replay_key"]:
                path = replay_dir / f"{row['replay_key']}.ndjson.gz"
            self._offer_candidate(row, row["epic_score"], row["battle_key"], path)

    async def run(self) -> None:
        """Flush, sample and watch the season phases until cancelled."""
        next_sample = time.monotonic()
        while True:
            try:
                self._poll_phases()
                if time.monotonic() >= next_sample:
                    next_sample = time.monotonic() + self._cfg.sample_interval_s
                    await self.sample_now()
                await self.flush()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("Telemetry loop failed — continuing")
            await asyncio.sleep(self._cfg.flush_interval_s)

    async def close(self) -> None:
        try:
            await self.flush()
            await self._store.close()
        except Exception:
            log.exception("Telemetry shutdown failed")

    async def flush(self) -> None:
        async with self._lock:
            if not self._buffer:
                return
            rows = list(self._buffer)
            self._buffer.clear()
            try:
                await self._store.write(rows)
                self.last_flush = time.time()
            except Exception:
                log.exception("Telemetry flush failed — %d rows kept for retry", len(rows))
                self._buffer.extendleft(reversed(rows))
                self._trim()

    async def vacuum_into(self, target: Path) -> None:
        try:
            await self.flush()
            async with self._lock:
                await self._store.vacuum_into(target)
        except Exception:
            log.exception("Telemetry copy to %s failed", target)

    def status(self) -> dict[str, Any]:
        return {
            "enabled": True, "buffered": len(self._buffer), "dropped": self.dropped,
            "last_flush": self.last_flush,
        }

    # -- Buffer ----------------------------------------------------------

    def current_season(self) -> int:
        """Season that new facts belong to.

        After the wipe the counter still shows the finished season until the new
        one starts, but new sign-ups already belong to the next.
        """
        return global_state.get_season_number() + (1 if global_state.is_season_wipe_done() else 0)

    def _sync_season(self) -> int:
        season = self.current_season()
        if season != self._season:
            self._season = season
            self._era_by_uid.clear()
            self._held.clear()
            self._sizes.clear()
            self._candidates.clear()
            self._pins.clear()
            self._pin_paths.clear()
        return season

    def _push(self, table: str, row: dict[str, Any]) -> None:
        self._buffer.append((table, row))
        self._trim()

    def _trim(self) -> None:
        while len(self._buffer) > self._cfg.max_buffer_rows:
            self._buffer.popleft()
            self.dropped += 1

    # -- Hooks -----------------------------------------------------------

    def emit(
        self,
        kind: str,
        uid: int,
        *,
        other_uid: int | None = None,
        key: str | None = None,
        amount: float | None = None,
        category: str | None = None,
        data: dict[str, Any] | None = None,
    ) -> None:
        """Buffer one row of the ``events`` table."""
        try:
            season = self._sync_season()
            self._push("events", {
                "season": season, "ts": time.time(), "kind": kind, "uid": uid,
                "other_uid": other_uid, "key": key, "amount": amount, "category": category,
                "data": json.dumps(data) if data else None,
            })
        except Exception:
            log.exception("Telemetry emit %s failed", kind)

    def spend(
        self, uid: int, category: str, amount: float,
        key: str | None = None, resource: str = "gold",
    ) -> None:
        """A resource left the empire for something it bought."""
        if amount > 0 and uid not in _SYSTEM_UIDS:
            self.emit("spend", uid, key=key, amount=float(amount), category=category,
                      data={"resource": resource})

    def gain(
        self, uid: int, category: str, amount: float,
        key: str | None = None, resource: str = "gold",
    ) -> None:
        if amount > 0 and uid not in _SYSTEM_UIDS:
            self.emit("gain", uid, key=key, amount=float(amount), category=category,
                      data={"resource": resource})

    def player_joined(self, uid: int, name: str) -> None:
        try:
            season = self._sync_season()
            self._era_by_uid[uid] = ERA_ORDER[0]
            self._push("players", {
                "season": season, "uid": uid, "name": name, "is_bot": 0, "joined_at": time.time(),
            })
            self.emit("player_joined", uid)
        except Exception:
            log.exception("Telemetry player_joined failed")

    def attack_launched(
        self, attacker_uid: int, defender_uid: int, army: "Army | None", spy: bool = False,
    ) -> None:
        try:
            value = None
            if army is not None:
                value = empire_metrics.army_gold([army], self._empires._upgrades.items)
            self.emit("spy_launched" if spy else "attack_launched", attacker_uid,
                      other_uid=defender_uid, amount=value)
        except Exception:
            log.exception("Telemetry attack_launched failed")

    def artifact_transfer(
        self, artifact_iid: str, from_uid: int | None, to_uid: int | None, cause: str,
    ) -> None:
        """Close the previous holder's interval and open the new holder's."""
        if self._sync_season() == self._archived_season:
            return
        if from_uid is not None and from_uid not in _SYSTEM_UIDS:
            self._held.discard((from_uid, artifact_iid))
            self.emit("artifact_lost", from_uid, other_uid=to_uid, key=artifact_iid, category=cause)
        if to_uid is not None and to_uid not in _SYSTEM_UIDS:
            self._held.add((to_uid, artifact_iid))
            self.emit("artifact_gained", to_uid, other_uid=from_uid, key=artifact_iid,
                      category=cause)

    def on_item_completed(self, uid: int, iid: str) -> None:
        try:
            empire = self._empires.get(uid)
            if empire is None or uid in _SYSTEM_UIDS:
                return
            self._sync_season()
            item = self._empires._upgrades.get(iid)
            self.emit("item_completed", uid, key=iid,
                      category=item.item_type.value if item else None)
            era = self._empires.get_current_era(empire)
            before = self._era_by_uid.get(uid, ERA_ORDER[0])
            gained = ERA_ORDER.index(era) - ERA_ORDER.index(before)
            if gained > 0:
                skipped = ERA_ORDER[ERA_ORDER.index(before) + 1:ERA_ORDER.index(era)]
                self.emit("era_reached", uid, key=era,
                          data={"skipped": skipped} if skipped else None)
            self._era_by_uid[uid] = era
            if iid == self._gc.end_criterion and not self._rally_logged:
                self._rally_logged = True
                self.emit("season_phase", uid, key="rally_started")
        except Exception:
            log.exception("Telemetry on_item_completed failed uid=%s iid=%s", uid, iid)

    def _phase_flags(self) -> tuple[bool, bool]:
        ended = (global_state.get_end_criterion_activated() is not None
                 and not global_state.is_end_rally_active(self._gc))
        return ended, global_state.is_season_wipe_done()

    def _poll_phases(self) -> None:
        ended, wiped = self._phase_flags()
        number = global_state.get_season_number()
        was_ended, was_wiped = self._phase
        if ended and not was_ended:
            self.emit("season_phase", 0, key="rally_ended")
        if wiped and not was_wiped:
            self.emit("season_phase", 0, key="wipe")
            self._rally_logged = False
        if number != self._phase_season:
            self.emit("season_phase", 0, key="season_start")
        self._phase = (ended, wiped)
        self._phase_season = number

    # -- Samples ---------------------------------------------------------

    async def sample_now(self) -> None:
        """Buffer one state row per player empire (paused while the game is frozen)."""
        if global_state.is_season_reset_triggered():
            return
        online = await self._online_uids() if self._online_uids else set()
        season = self._sync_season()
        now = time.time()
        rows: list[dict[str, Any]] = []
        held: set[tuple[int, str]] = set()
        for empire in list(self._empires.all_empires.values()):
            if empire.uid in _SYSTEM_UIDS:
                continue
            held.update((empire.uid, iid) for iid in empire.artifacts)
            try:
                row = self.build_sample(empire)
            except Exception:
                log.exception("Telemetry sample failed uid=%d", empire.uid)
                continue
            row.update(season=season, ts=now, online=int(empire.uid in online))
            rows.append(row)
            self._push("players", {
                "season": season, "uid": empire.uid, "name": empire.name,
                "is_bot": int(empire.is_bot),
            })
        for rank, row in enumerate(sorted(rows, key=lambda r: -r["culture"]), start=1):
            row["culture_rank"] = rank
        for row in rows:
            self._push("empire_samples", row)
        # Reconcile relic holdings: covers every path without an explicit hook.
        for uid, iid in held - self._held:
            self.artifact_transfer(iid, None, uid, "observed")
        for uid, iid in self._held - held:
            self.artifact_transfer(iid, uid, None, "observed")

    def _income(self, empire: "Empire") -> dict[str, float]:
        """Gold and culture per second, as ``_generate_resources`` would add them."""
        svc = self._empires
        citizen = svc.effective_citizen_effect(empire)
        merchants = empire.citizens.get("merchant", 0)
        artists = empire.citizens.get("artist", 0)
        scientists = empire.citizens.get("scientist", 0)
        gold_mod = merchants * citizen
        gold_mod += (artists + scientists) * empire.get_effect("other_citizen_gold_modifier", 0.0)
        gold_mod += empire.get_effect("gold_modifier", 0.0) + svc.building_gold_modifier(empire)
        gold = (svc._base_gold + empire.get_effect("gold_offset", 0.0)) * (1 + gold_mod)
        culture_mod = artists * citizen + empire.get_effect("culture_modifier", 0.0)
        culture = (svc._base_culture + empire.get_effect("culture_offset", 0.0)) * (1 + culture_mod)
        return {"gold": gold, "culture": culture}

    def build_sample(self, empire: "Empire") -> dict[str, Any]:
        """State columns of one empire (without season, ts, online and rank)."""
        items = self._empires._upgrades.items
        towers = empire_metrics.placed_tower_iids(empire, items)
        income = self._income(empire)
        tiles = {k: (v.get("type", "") if isinstance(v, dict) else v)
                 for k, v in empire.hex_map.items()}
        path = find_path_from_spawn_to_castle(tiles) if tiles else None
        era = self._empires.get_current_era(empire)
        return {
            "uid": empire.uid,
            "culture": round(empire.resources.get("culture", 0.0), 1),
            "gold": round(empire.resources.get("gold", 0.0), 1),
            "life": round(empire.resources.get("life", 0.0), 2),
            "max_life": empire.max_life,
            "culture_rate": income["culture"],
            "gold_rate": income["gold"],
            "era_idx": ERA_ORDER.index(era),
            "buildings_done": sum(1 for v in empire.buildings.values() if v == 0.0),
            "knowledge_done": sum(1 for v in empire.knowledge.values() if v == 0.0),
            "build_busy": int(empire.build_queue is not None),
            "research_busy": int(empire.research_queue is not None),
            "towers": len(towers),
            "tower_value": empire_metrics.tower_gold(towers, items),
            "tiles": empire_metrics.territory_tiles(empire),
            "path_len": len(path) if path else 0,
            "merchants": empire.citizens.get("merchant", 0),
            "scientists": empire.citizens.get("scientist", 0),
            "artists": empire.citizens.get("artist", 0),
            "artifacts": json.dumps(empire.artifacts),
            "ruler_level": self._empires.ruler_level_from_xp(empire.ruler.xp),
            "ruler_xp": round(empire.ruler.xp, 1),
            "armies": len(empire.armies),
            "army_value": empire_metrics.army_gold(empire.armies, items),
            "workshop_levels": sum(sum(s.values()) for s in empire.item_upgrades.values()),
            "ai_heat": getattr(empire, "ai_heat", 0.0),
            "incoming_attacks": len(self._attacks.get_incoming(empire.uid)) if self._attacks else 0,
        }

    # -- Battles ---------------------------------------------------------

    def record_battle(
        self,
        battle: "BattleState",
        loot: dict[str, Any],
        stolen_artifacts: list[tuple[str, int]],
        replay_path: Path | None = None,
        replay_key: str = "",
        pvp_gold_bonus: float = 0.0,
        critter_gold_bonus: float = 0.0,
        crashed: bool = False,
    ) -> None:
        """Store the facts and the epic score of a finished battle.

        A crashed battle only moves its stolen relics; it gets no row.
        """
        try:
            defender = battle.defender
            if defender is None or defender.uid in _SYSTEM_UIDS:
                return
            for iid, winner_uid in stolen_artifacts:
                self.artifact_transfer(iid, defender.uid, winner_uid, "battle")
            if not crashed:
                self._record_battle_row(
                    battle, defender, loot, stolen_artifacts, replay_path, replay_key,
                    pvp_gold_bonus, critter_gold_bonus,
                )
        except Exception:
            log.exception("Telemetry record_battle failed bid=%s", getattr(battle, "bid", "?"))

    def _record_battle_row(
        self, battle: "BattleState", defender: "Empire", loot: dict[str, Any],
        stolen: list[tuple[str, int]], replay_path: Path | None, replay_key: str,
        pvp_gold_bonus: float, critter_gold_bonus: float,
    ) -> None:
        season = self._sync_season()
        items = self._empires._upgrades.items
        attackers: list[dict[str, Any]] = []
        for uid in dict.fromkeys(battle.attacker_uids):
            armies = [a for a in battle.armies.values() if a.uid == uid]
            empire = self._empires.get(uid)
            attackers.append({
                "uid": uid,
                "ai": uid == AI_UID,
                "era": self._empires.get_current_era(empire)
                       if empire is not None and uid != AI_UID else None,
                "waves": sum(len(a.waves) for a in armies),
                "army_value": round(empire_metrics.army_gold(armies, items), 1),
            })
        humans = sum(1 for a in attackers if not a["ai"])
        era = self._empires.get_current_era(defender)
        tower_value = empire_metrics.tower_gold([s.iid for s in battle.structures.values()], items)
        size = tower_value + sum(a["army_value"] for a in attackers)
        sizes = self._sizes.setdefault(era, [])
        bisect.insort(sizes, size)
        median = statistics.median(sizes)
        life_end = (battle.defender_life_at_end if battle.defender_life_at_end is not None
                    else defender.resources.get("life", 0.0))
        won = bool(battle.defender_won)
        if not won:
            closeness = (battle.critters_killed / battle.critters_spawned
                         if battle.critters_spawned else 0.0)
        elif battle.critters_reached > 0 and defender.max_life > 0:
            closeness = 1.0 - life_end / defender.max_life
        else:
            closeness = 0.0  # nothing got through, so it was not close
        closeness = min(1.0, max(0.0, closeness))
        size_score = math.log2(1 + size / median) if median > 0 else 0.0
        coalition = max(0, humans - 1)
        epic = self._cfg.epic
        score = (epic.weight_size * size_score + epic.weight_coalition * coalition
                 + epic.weight_closeness * closeness + epic.weight_relics * len(stolen))
        if humans == 0:
            score *= epic.ai_battle_factor
        ended = time.time()
        key = replay_key or f"{int(ended * 1000)}_{battle.bid}"
        row: dict[str, Any] = {
            "season": season, "battle_key": key, "bid": battle.bid,
            "replay_key": replay_key or None, "ended_at": ended,
            "duration_s": round(battle.elapsed_ms / 1000, 1),
            "defender_uid": defender.uid, "defender_era": era,
            "is_ai": int(AI_UID in battle.attacker_uids), "n_human_attackers": humans,
            "attackers": json.dumps(attackers), "defender_won": int(won),
            "life_lost": float(battle.defender_losses.get("life", 0.0)),
            "life_end": life_end, "max_life": defender.max_life,
            "critters_spawned": battle.critters_spawned,
            "critters_killed": battle.critters_killed,
            "critters_reached": battle.critters_reached,
            "waves": sum(a["waves"] for a in attackers), "towers": len(battle.structures),
            "tower_value": tower_value, "def_gold_earned": battle.defender_gold_earned,
            "loot": json.dumps({
                **loot, "pvp_gold_bonus": pvp_gold_bonus,
                "critter_gold_bonus": critter_gold_bonus,
            }, default=str),
            "antifarm": int(bool(battle.farming_attacker_uids)),
            "ruler_reached": int(battle.ruler_reached_goal),
            "size_score": size_score, "coalition": coalition, "closeness": closeness,
            "relics_stolen": len(stolen), "epic_score": score, "replay_pinned": 0,
        }
        self._push("battles", row)
        self._record_units(battle, key, season, era, row["is_ai"], won)
        # The pin flag is set on the buffered row before it is written.
        self._offer_candidate(row, score, key, replay_path)

    def _record_units(
        self, battle: "BattleState", key: str, season: int, defender_era: str,
        is_ai: int, won: bool,
    ) -> None:
        """One row per tower type and per critter type that took part in the battle."""
        items = self._empires._upgrades.items
        era_index = self._empires._item_era_index

        def era_of(iid: str) -> str:
            idx = era_index.get(iid, 0)
            return ERA_ORDER[idx] if idx < len(ERA_ORDER) else ERA_ORDER[-1]

        base = {"season": season, "battle_key": key, "defender_era": defender_era,
                "is_ai": is_ai, "defender_won": int(won)}
        towers: dict[str, dict[str, Any]] = {}
        for sid, structure in battle.structures.items():
            unit = towers.setdefault(structure.iid, {"n": 0, "damage": 0.0, "kills": 0})
            unit["n"] += 1
            unit["damage"] += battle.tower_damage.get(sid, 0.0)
            unit["kills"] += battle.tower_kills.get(sid, 0)
        for iid, unit in towers.items():
            item = items.get(iid)
            cost = item.costs.get("gold", 0.0) if item else 0.0
            self._push("battle_units", base | {
                "side": "tower", "iid": iid, "era": era_of(iid), "n": unit["n"],
                "value": cost * unit["n"], "damage": round(unit["damage"], 1),
                "kills": unit["kills"],
            })
        for iid, stats in battle.critter_stats.items():
            item = items.get(iid)
            spawned = int(stats.get("spawned", 0))
            self._push("battle_units", base | {
                "side": "critter", "iid": iid, "era": era_of(iid), "n": spawned,
                "value": (item.value if item else 0.0) * spawned, "spawned": spawned,
                "killed": int(stats.get("killed", 0)), "reached": int(stats.get("reached", 0)),
                "life_damage": round(stats.get("life_damage", 0.0), 2),
            })

    # -- Epic candidates and replay pins ---------------------------------

    def _offer_candidate(
        self, row: dict[str, Any], score: float, key: str, replay_path: Path | None,
    ) -> None:
        limit = self._cfg.epic.per_player_max + self._cfg.epic.candidate_buffer
        for uid in battle_participants(row):
            best = self._candidates.setdefault(uid, [])
            bisect.insort(best, (score, key))
            self._pins.setdefault(key, set()).add(uid)
            if len(best) > limit:
                _, evicted = best.pop(0)
                holders = self._pins.get(evicted, set())
                holders.discard(uid)
                if not holders:
                    self._unpin(evicted)
        if key in self._pins and replay_path is not None:
            pinned = self._pin(key, replay_path)
            if "replay_pinned" in row:
                row["replay_pinned"] = int(pinned)

    def _pin(self, key: str, replay_path: Path) -> bool:
        """Hardlink a replay into ``<replays>/epic/`` so the age cleanup keeps it."""
        target = replay_path.parent / EPIC_SUBDIR / replay_path.name
        try:
            if not target.exists():
                if not replay_path.exists():
                    return False
                target.parent.mkdir(parents=True, exist_ok=True)
                try:
                    os.link(replay_path, target)
                except OSError:
                    shutil.copy2(replay_path, target)
            self._pin_paths[key] = target
            return True
        except OSError:
            log.warning("Could not pin replay %s", replay_path, exc_info=True)
            return False

    def _unpin(self, key: str) -> None:
        self._pins.pop(key, None)
        path = self._pin_paths.pop(key, None)
        if path is not None:
            path.unlink(missing_ok=True)
            self._push("unpin", {"season": self._season, "battle_key": key})

    def _replay_dir(self) -> Path:
        from gameserver.persistence import replay
        return Path(replay.DEFAULT_REPLAY_DIR)

    # -- Season end ------------------------------------------------------

    async def select_epic(self, season: int) -> list[dict[str, Any]]:
        await self.flush()
        battles = await self._store.fetch_all(
            "SELECT season, battle_key, bid, replay_key, ended_at, defender_uid, attackers,"
            " epic_score FROM battles WHERE season = ?", (season,),
        )
        epic = self._cfg.epic
        return pick_epic(battles, epic.per_player_min, epic.per_player_max,
                         epic.quality_percentile)

    async def archive(self, results_dir: Path, season: int) -> None:
        """Close the season: relics, epic selection, replay copies and database copy."""
        try:
            self._poll_phases()
            for uid, iid in sorted(self._held):
                self.artifact_transfer(iid, uid, None, "season_end")
            self._archived_season = season
            picks = await self.select_epic(season)
            async with self._lock:
                await self._store.replace_epic_battles(season, picks)

            selected = {p["battle_key"] for p in picks}
            copies = [self._pin_paths[k] for k in selected if k in self._pin_paths]
            await asyncio.get_running_loop().run_in_executor(
                None, _copy_replays, copies, results_dir / "epic_replays")
            for key in [k for k in self._pin_paths if k not in selected]:
                self._unpin(key)
            await self.vacuum_into(results_dir / "telemetry.db")
            log.info("Telemetry archived: season %d, %d epic picks, %d replays",
                     season, len(picks), len(copies))
        except Exception:
            log.exception("Telemetry archive failed")


def _copy_replays(sources: list[Path], target_dir: Path) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    for source in sources:
        if source.exists():
            shutil.copy2(source, target_dir / source.name)
