"""Empire service — manages empire state transitions.

Responsibilities:
- Resource generation (gold, culture, life) with citizen bonuses
- Building construction progress
- Research progress
- Citizen management
- Structure placement / removal
- Effect accumulation
- Life management

All methods operate on Empire model objects. No network I/O.
"""

from __future__ import annotations

import asyncio
import logging
import math
from typing import TYPE_CHECKING, Any, Optional

if TYPE_CHECKING:
    from gameserver.engine.upgrade_provider import UpgradeProvider
    from gameserver.util.events import EventBus

from gameserver.engine.telemetry import NullTelemetry
from gameserver.engine.building_boost import (
    BOOST_EFFECT_KEYS, boost_by_cell, boost_building_effects, building_boosters, find_boosters,
)
from gameserver.loaders.game_config_loader import GameConfig, RulerLevelCurve
from gameserver.models.empire import Empire
from gameserver.util.eras import ERA_ORDER

log = logging.getLogger(__name__)

RULER_MAX_LEVEL = 18


def _ruler_level_t(level: int, curve: "RulerLevelCurve") -> float:
    """Normalized [0, 1] progress along the level -> stat curve for `level`."""
    norm = max(0.0, min(1.0, (level - 1) / (RULER_MAX_LEVEL - 1)))
    if curve.type == "sigmoid":
        mid_norm = (curve.midpoint - 1) / (RULER_MAX_LEVEL - 1)
        def _raw(x: float) -> float:
            return 1.0 / (1.0 + math.exp(-curve.steepness * (x - mid_norm)))
        raw0, raw1 = _raw(0.0), _raw(1.0)
        return (_raw(norm) - raw0) / (raw1 - raw0)
    return float(norm ** curve.power)


def ruler_scale(scale_min: float, scale_max: float, level: int, curve: "RulerLevelCurve") -> float:
    """Visual battle scale of a ruler: interpolated from scale_min to scale_max along the level curve."""
    return scale_min + (scale_max - scale_min) * _ruler_level_t(level, curve)


def ruler_critter_stats(
    ruler_cfg: "dict[str, Any]",
    level: int,
    aura_effects: "dict[str, float] | None" = None,
    curve: "RulerLevelCurve | None" = None,
) -> "dict[str, Any]":
    """Compute level-scaled critter stats for a ruler.

    All numeric combat attributes are linearly interpolated between their
    _min and _max values based on level / RULER_MAX_LEVEL, along the shape
    given by `curve` (defaults to game.yaml's ruler_level_curve via caller).
    """
    t = _ruler_level_t(level, curve or RulerLevelCurve())
    def _lerp(lo: float, hi: float) -> float:
        return lo + (hi - lo) * t
    return {
        "speed":       _lerp(ruler_cfg["speed_min"],   ruler_cfg["speed_max"]),
        "health":      _lerp(ruler_cfg["health_min"],  ruler_cfg["health_max"]),
        "armour":      _lerp(ruler_cfg["armour_min"],  ruler_cfg["armour_max"]),
        "damage":      round(_lerp(ruler_cfg["damage_min"],  ruler_cfg["damage_max"])),
        "value":       _lerp(ruler_cfg["value_min"],   ruler_cfg["value_max"]),
        "scale":        ruler_scale(ruler_cfg["scale_min"], ruler_cfg["scale_max"], level, curve or RulerLevelCurve()),
        "sprite_y_offset": ruler_cfg.get("sprite_y_offset", 0.0),
        "animation":    ruler_cfg["animation"],
        "aura_radius":  _lerp(ruler_cfg.get("aura_min", 0.0), ruler_cfg.get("aura_max", 0.0)),
        "aura_effects": aura_effects or {},
    }


class EmpireService:
    """Service for all empire state management.

    Args:
        upgrade_provider: Tech tree database for item lookups.
        event_bus: Event bus for inter-service communication.
    """

    _ERA_ORDER: list[str] = ERA_ORDER

    def __init__(self, upgrade_provider: UpgradeProvider, event_bus: EventBus,
                 game_config: GameConfig | None = None,
                 knowledge_era_groups: dict[str, list[str]] | None = None,
                 building_era_groups: dict[str, list[str]] | None = None,
                 item_era_index: dict[str, int] | None = None,
                 rulers: dict[str, Any] | None = None) -> None:
        self._upgrades = upgrade_provider
        self._events = event_bus
        self._empires: dict[int, Empire] = {}  # uid → Empire
        self._mutation_locks: dict[int, asyncio.Lock] = {}  # uid → lock guarding resource-spending ops

        # Game balance constants (fall back to defaults if no config)
        _gc = game_config if game_config is not None else GameConfig()
        self._gc = _gc
        self._base_gold = _gc.base_gold_per_sec
        self._base_culture = _gc.base_culture_per_sec
        self._citizen_effect = _gc.citizen_effect
        self._base_build_speed = _gc.base_build_speed
        self._base_research_speed = _gc.base_research_speed
        self._siege_construction_per_army = _gc.base_siege_construction_speed_per_army_modifier
        self._base_restore_life = _gc.restore_life_after_loss_offset
        self._knowledge_era_groups: dict[str, list[str]] = knowledge_era_groups or {}
        self._building_era_groups: dict[str, list[str]] = building_era_groups or {}
        self._item_era_index: dict[str, int] = item_era_index or {}
        self._rulers: dict[str, Any] = rulers or {}
        self._next_aid: int = 1  # global army ID counter
        self._database: Any | None = None
        self._telemetry: Any = NullTelemetry()
        self._attack_service: Any | None = None

        # World-space tile ownership index: (world_q, world_r) -> owner uid.
        # Rebuilt lazily from all empires; avoids the O(empires*tiles) scan
        # that /api/map/neighbors and /api/global-map used to do per request.
        self._world_tile_owner: dict[tuple[int, int], int] | None = None
        self._tile_index_dirty: bool = True

    # -- Army ID allocation ----------------------------------------------

    def next_army_id(self) -> int:
        """Return a globally unique army ID and increment the counter."""
        aid = self._next_aid
        self._next_aid += 1
        return aid

    def sync_aid_counter(self) -> None:
        """Set _next_aid above the highest AID across all empires.

        Call after loading state so new IDs never collide with existing ones.
        """
        max_aid = 0
        for empire in self._empires.values():
            for army in empire.armies:
                if army.aid > max_aid:
                    max_aid = army.aid
        self._next_aid = max_aid + 1
        log.info("Army ID counter synced: next_aid=%d", self._next_aid)

    # -- Empire registry -------------------------------------------------

    def register(self, empire: Empire) -> None:
        """Add an empire to the managed set."""
        self._empires[empire.uid] = empire
        self.invalidate_tile_index()
        log.info("Empire registered: uid=%d name=%r", empire.uid, empire.name)

    def unregister(self, uid: int) -> Optional[Empire]:
        """Remove and return an empire from the managed set."""
        self.invalidate_tile_index()
        self._mutation_locks.pop(uid, None)
        return self._empires.pop(uid, None)

    def mutation_lock(self, uid: int) -> asyncio.Lock:
        """Return the per-empire lock serializing concurrent resource-spending requests.

        Two requests racing on the same empire (e.g. a duplicated tile-buy
        submission) can otherwise both pass a check-then-act validation before
        either writes its result, double-spending gold. Handlers that check
        state and then mutate resources/hex_map for a single empire must hold
        this lock for the whole check+mutate section.
        """
        lock = self._mutation_locks.get(uid)
        if lock is None:
            lock = asyncio.Lock()
            self._mutation_locks[uid] = lock
        return lock

    def wipe_all_empires(self) -> list[int]:
        """Remove all empires from the in-memory registry. Returns list of removed UIDs."""
        uids = list(self._empires.keys())
        self._empires.clear()
        self.invalidate_tile_index()
        log.info("All empires wiped (%d total)", len(uids))
        return uids

    # -- World tile ownership index --------------------------------------

    def invalidate_tile_index(self) -> None:
        """Mark the world tile-ownership index stale (rebuilt on next use).

        Call after any mutation that changes which empire owns which tile:
        registering/unregistering an empire or saving/buying a hex tile.
        """
        self._tile_index_dirty = True

    def world_tile_owner(self) -> dict[tuple[int, int], int]:
        """Return ``(world_q, world_r) -> owner uid`` for every owned tile.

        Rebuilt from scratch only when stale (mirrors the full-recompute
        pattern of :meth:`recalculate_effects`). World coords are the empire's
        local hex coords offset by its global spawn position.
        """
        if self._tile_index_dirty or self._world_tile_owner is None:
            index: dict[tuple[int, int], int] = {}
            for emp in self._empires.values():
                for key in emp.hex_map:
                    try:
                        eq, er = (int(v) for v in key.split(","))
                    except (ValueError, AttributeError):
                        continue
                    index[(eq, er)] = emp.uid
            self._world_tile_owner = index
            self._tile_index_dirty = False
        return self._world_tile_owner

    def get(self, uid: int) -> Optional[Empire]:
        """Look up an empire by UID."""
        return self._empires.get(uid)

    def find_by_name(self, name: str) -> Optional[Empire]:
        """Look up an empire by name (case-insensitive)."""
        name_lower = name.lower()
        for empire in self._empires.values():
            if empire.name.lower() == name_lower:
                return empire
        return None

    @property
    def all_empires(self) -> dict[int, Empire]:
        """Read-only access to all managed empires."""
        return self._empires

    # -- Era -------------------------------------------------------------

    def get_current_era(self, empire: Empire) -> str:
        """Return the current era key for the given empire.

        Criterion: the first completed knowledge item of an era unlocks that
        era.  The empire's era is the highest era in which at least one
        knowledge item has been completed (remaining effort == 0).

        Returns the era key string (e.g. ``"iron"``).  Falls back to
        ``"stone"`` when no knowledge has been completed yet.
        """
        if not self._knowledge_era_groups and not self._building_era_groups:
            return self._ERA_ORDER[0]
        done_knowledge = {iid for iid, remaining in empire.knowledge.items() if remaining == 0.0}
        done_buildings = {iid for iid, remaining in empire.buildings.items() if remaining == 0.0}
        current = self._ERA_ORDER[0]
        for era_key in self._ERA_ORDER:
            k_items = self._knowledge_era_groups.get(era_key, [])
            b_items = self._building_era_groups.get(era_key, [])
            if any(iid in done_knowledge for iid in k_items) or any(iid in done_buildings for iid in b_items):
                current = era_key
        return current

    # -- Tick ------------------------------------------------------------

    def step_all(self, dt: float) -> None:
        """Advance all registered empires by dt seconds."""
        for empire in list(self._empires.values()):
            self.step(empire, dt)

    def step(self, empire: Empire, dt: float) -> None:
        """Advance a single empire by dt seconds: resources, building, research."""
        self._generate_resources(empire, dt)
        self._progress_buildings(empire, dt)
        self._progress_knowledge(empire, dt)

    # -- Resource generation ---------------------------------------------

    def income_per_second(self, empire: Empire) -> dict[str, float]:
        """Current gold, culture and life income per second (also sent to the client)."""
        eff_citizen_effect = self.effective_citizen_effect(empire)

        # Gold: base * modifier + offset
        merchant_count = empire.citizens.get("merchant", 0)
        artist_count = empire.citizens.get("artist", 0)
        scientist_count_g = empire.citizens.get("scientist", 0)
        gold_modifier = merchant_count * eff_citizen_effect
        gold_modifier += (artist_count + scientist_count_g) * empire.get_effect("other_citizen_gold_modifier", 0.0)
        gold_modifier += empire.get_effect("gold_modifier", 0.0)
        gold_modifier += self.building_gold_modifier(empire)
        gold_offset = empire.get_effect("gold_offset", 0.0)
        # gold_interest is a %/hour rate on the current balance, so divide by 3600 (s/h)
        # to get the per-second gain applied each tick — e.g. 0.01 = +1% of current gold per hour.
        gold_interest_gain = empire.resources.get("gold", 0.0) * empire.get_effect("gold_interest", 0.0) / 3600.0

        # Culture: base * modifier + offset
        culture_modifier = artist_count * eff_citizen_effect
        culture_modifier += empire.get_effect("culture_modifier", 0.0)
        culture_offset = empire.get_effect("culture_offset", 0.0)
        # culture_interest works like gold_interest: %/hour of the current balance.
        culture_interest_gain = empire.resources.get("culture", 0.0) * empire.get_effect("culture_interest", 0.0) / 3600.0

        # Life: regeneration only, boosted while the empire is in a battle
        life_regen = max(0.0, empire.get_effect("life_regen_modifier", 0.0))
        battle_boost = empire.get_effect("restore_life_during_battle_modifier", 0.0)
        if life_regen > 0 and battle_boost > 0:
            from gameserver.network.handlers._core import _active_battles
            if empire.uid in _active_battles:
                life_regen += battle_boost

        return {
            "life": life_regen,
            "gold": (self._base_gold + gold_offset) * (1 + gold_modifier) + gold_interest_gain,
            "culture": (self._base_culture + culture_offset) * (1 + culture_modifier) + culture_interest_gain,
        }

    def _generate_resources(self, empire: Empire, dt: float) -> None:
        """Generate gold, culture and life based on citizens and effects."""
        income = self.income_per_second(empire)
        empire.resources["gold"] += income["gold"] * dt
        empire.resources["culture"] += income["culture"] * dt

        if income["life"] > 0:
            empire.resources["life"] = min(
                empire.resources.get("life", 0.0) + income["life"] * dt,
                empire.max_life,
            )

    # -- Build progress --------------------------------------------------

    def _progress_buildings(self, empire: Empire, dt: float) -> None:
        """Tick building construction for the single active build item.

        Mirrors `_progress_knowledge`'s guard against a pre-zeroed `remaining`
        (see that method's docstring) — same fix, for parity, in case a future
        mechanic ever mutates `empire.buildings[iid]` directly the way
        knowledge-steal loot does today.
        """
        if empire.build_queue is None:
            return

        iid = empire.build_queue
        remaining = empire.buildings.get(iid, 0.0)
        if remaining > 0:
            # Build speed: (base + offset) * (1 + modifier) * (1 - siege_penalty)
            speed = (self._base_build_speed + empire.get_effect("build_speed_offset", 0.0)) * (1.0 + empire.get_effect("build_speed_modifier", 0.0))
            siege_penalty = self._siege_construction_speed_penalty(empire)
            if siege_penalty > 0:
                speed *= (1.0 - siege_penalty)
            remaining -= dt * speed

        if remaining <= 0:
            remaining = 0.0
            empire.build_queue = None
            empire.buildings[iid] = remaining
            self._apply_effects(empire, iid)
            log.info("Empire %d: building %s completed", empire.uid, iid)
            from gameserver.util.events import ItemCompleted
            self._events.emit(ItemCompleted(empire_uid=empire.uid, iid=iid))
            return
        empire.buildings[iid] = remaining

    def _siege_construction_speed_penalty(self, empire: Empire) -> float:
        """Return the fractional build speed reduction caused by in-siege attackers.

        Each army currently in siege against this empire reduces construction speed
        by base_siege_construction_speed_per_army_modifier, capped at
        max_siege_construction_speed_modifier from the empire's current era_effects.
        """
        if self._attack_service is None:
            return 0.0
        from gameserver.models.attack import AttackPhase
        siege_count = sum(
            1 for a in self._attack_service.get_incoming(empire.uid)
            if a.phase == AttackPhase.IN_SIEGE
        )
        if siege_count == 0:
            return 0.0
        per_army = self._siege_construction_per_army - empire.get_effect("siege_construction_speed_per_army_modifier", 0.0)
        per_army = max(0.0, per_army)
        raw = siege_count * per_army
        max_penalty = empire.effects.get("max_siege_construction_speed_modifier")
        if max_penalty is None:  # no cap configured
            return raw
        # Buildings (and their boosts) lower the cap; at or below zero nothing is left to disrupt.
        return min(raw, max(0.0, max_penalty))

    def _progress_knowledge(self, empire: Empire, dt: float) -> None:
        """Tick research progress for the single active research item.

        `remaining` can already be <= 0 at the start of a tick — e.g. an
        attacker's own in-progress research finished off by knowledge stolen
        during a battle (see handlers/battle_task.py's knowledge-steal loot).
        Completion always goes through `complete_knowledge()` so the gold
        bounty and ItemCompleted event fire exactly once regardless of which
        path zeroed `remaining`.
        """
        if empire.research_queue is None:
            return

        iid = empire.research_queue
        remaining = empire.knowledge.get(iid, 0.0)
        if remaining > 0:
            # Research speed: (base + offset) * (1 + modifier + n_scientists * citizen_effect * scientist_bonus)
            scientist_count = empire.citizens.get("scientist", 0)
            scientist_bonus = 1.0 + empire.get_effect("scientist_citizen_bonus", 0.0)
            speed = (self._base_research_speed + empire.get_effect("research_speed_offset", 0.0)) * (1.0 + empire.get_effect("research_speed_modifier", 0.0) + scientist_count * self.effective_citizen_effect(empire) * scientist_bonus)
            remaining -= dt * speed

        if remaining <= 0:
            if empire.research_queue == iid:
                empire.research_queue = None
            self.complete_knowledge(empire, iid)
            return
        empire.knowledge[iid] = remaining

    def complete_knowledge(self, empire: Empire, iid: str) -> None:
        """Finish researching `iid`: apply effects, pay the gold bounty, emit the event.

        Called both from the normal per-tick progress path above and from
        knowledge-steal loot (`handlers/battle_task.py`), which can push a
        winner's *non-active* knowledge item (not necessarily their current
        `research_queue`) to <=0 remaining directly — that path used to skip
        completion entirely, silently denying the gold_lump_sum_after_research
        bounty (Maja's Scholar's Bounty) whenever the stolen item wasn't the
        winner's actively-queued research.
        """
        empire.knowledge[iid] = 0.0
        self._apply_effects(empire, iid)
        lump = empire.get_effect("gold_lump_sum_after_research", 0.0)
        if lump > 0:
            empire.resources["gold"] = empire.resources.get("gold", 0.0) + lump
        log.info("Empire %d: knowledge %s completed", empire.uid, iid)
        from gameserver.util.events import ItemCompleted
        self._events.emit(ItemCompleted(empire_uid=empire.uid, iid=iid))

    # -- Effects ---------------------------------------------------------

    def _apply_effects(self, empire: Empire, iid: str) -> None:
        """Add the effects of a completed item to the empire.

        Performs a full recalculate because completing an item may change
        the era, which has its own set of effects. Also triggers the end
        rally if this item matches the configured end_criterion.
        """
        # Measure era before this item counts — temporarily hide it from the era check.
        if iid in empire.knowledge:
            _dict: dict[str, float] = empire.knowledge
        else:
            _dict = empire.buildings
        _stored = _dict.get(iid, 0.0)
        _dict[iid] = 1.0  # mark as unfinished so get_current_era ignores it
        _era_before = self.get_current_era(empire)
        _dict[iid] = _stored  # restore
        self.recalculate_effects(empire)
        _era_after = self.get_current_era(empire)
        if _era_after != _era_before:
            self._pay_era_entry_reward(empire, _era_after)
            from gameserver.engine.global_state import try_claim_first_era
            if try_claim_first_era(_era_after):
                import asyncio as _asyncio
                if self._database is not None:
                    _asyncio.ensure_future(
                        self._database.record_empire_stat(empire.uid, first_era_reached=1)
                    )
                    _asyncio.ensure_future(
                        self._database.record_era_first(_era_after, empire.uid, empire.name)
                    )
            # Check artifact grant when this empire reaches Era III (bronze)
            if _era_after == "bronze":
                import asyncio as _asyncio_lottery
                try:
                    _asyncio_lottery.get_running_loop().create_task(
                        self._maybe_grant_artifact_for_era3(empire)
                    )
                except RuntimeError:
                    pass
        if self._gc is not None and self._gc.end_criterion and iid == self._gc.end_criterion:
            from gameserver.engine.global_state import try_set_end_criterion_activated
            if try_set_end_criterion_activated(
                empire_uid=empire.uid,
                empire_name=empire.name,
            ):
                log.info(
                    "End criterion met: empire %d (%s) completed %s — end rally started",
                    empire.uid, empire.name, iid,
                )
                # Recalculate effects for ALL empires to apply rally effects immediately
                for emp in self._empires.values():
                    self.recalculate_effects(emp)

    def _pay_era_entry_reward(self, empire: Empire, era: str) -> None:
        """Pay the one-time gold/culture reward for entering `era`.

        The amounts are the empire's current `*_lump_sum_on_era_entry` effects.
        The era is recorded even if both are zero, so a bonus gained later is
        never paid retroactively.
        """
        if era in empire.rewarded_eras:
            return
        empire.rewarded_eras.append(era)
        for resource in ("gold", "culture"):
            lump = empire.get_effect(f"{resource}_lump_sum_on_era_entry", 0.0)
            if lump > 0:
                empire.resources[resource] = empire.resources.get(resource, 0.0) + lump
                log.info("Empire %d: era %s entry reward +%g %s", empire.uid, era, lump, resource)

    async def _maybe_grant_artifact_for_era3(self, empire: "Empire") -> None:
        """If the artifact ratio requires more artifacts in the world, grant one to this empire."""
        import random
        from gameserver.engine.ai_service import AI_UID
        from gameserver.models.items import ItemType
        from gameserver.util.eras import ERA_ORDER
        if self._gc is None or self._upgrades is None:
            return
        _min_era_idx = ERA_ORDER.index("bronze")
        eligible = [
            e for e in self._empires.values()
            if e.uid != AI_UID
            and ERA_ORDER.index(self.get_current_era(e)) >= _min_era_idx
        ]
        num_accounts = len(eligible)
        num_artifacts = sum(len(e.artifacts) for e in eligible)
        ratio = num_accounts / num_artifacts if num_artifacts > 0 else float("inf")
        log.info(
            "Artifact check (era3): eligible=%d artifacts=%d ratio=%.2f threshold=%d uid=%d",
            num_accounts, num_artifacts, ratio, self._gc.accounts_per_artifact, empire.uid,
        )
        if num_accounts == 0 or ratio <= self._gc.accounts_per_artifact:
            return
        all_artifact_iids = [item.iid for item in self._upgrades.get_by_type(ItemType.ARTIFACT)]
        # Artifacts are unique relics: never grant one that any empire already holds.
        held = {iid for e in self._empires.values() for iid in e.artifacts}
        candidates = [iid for iid in all_artifact_iids if iid not in held]
        if not candidates:
            return
        artifact_iid = random.choice(candidates)
        empire.artifacts.append(artifact_iid)
        import datetime as _dt
        now = _dt.datetime.now(_dt.timezone.utc)
        empire.artifact_acquired_at[artifact_iid] = now.isoformat()
        self._telemetry.artifact_transfer(artifact_iid, None, empire.uid, "era3_grant")
        self.recalculate_effects(empire)
        log.info("Artifact granted for era3: uid=%d artifact=%s", empire.uid, artifact_iid)
        if self._database is not None:
            import asyncio as _adb
            _loop = _adb.get_running_loop()
            _loop.create_task(
                self._database.record_artifact_acquired(empire.uid, artifact_iid, now.timestamp())
            )
            _loop.create_task(
                self._database.record_empire_stat_max(
                    empire.uid, "peak_artifacts_held", len(empire.artifacts),
                )
            )
            artifact_item = self._upgrades.get(artifact_iid)
            artifact_name = artifact_item.name if artifact_item else artifact_iid
            body = (
                f"Your empire has crossed into a new age — and the world has taken notice.\n\n"
                f"As you reached Era III, the balance of relics shifted. The cosmos withdrew "
                f"**{artifact_name}** from the vault of forgotten ages and placed it in your hands.\n\n"
                f"Guard it well, for others may come to claim it."
            )
            import asyncio as _amsg
            _amsg.get_running_loop().create_task(
                self._database.send_message(from_uid=0, to_uid=empire.uid, body=body)
            )

    def recalculate_effects(self, empire: Empire) -> None:
        """Rebuild empire effects from all completed buildings, knowledge, current era, and trophies."""
        empire.effects.clear()
        completed = {iid: r for iid, r in empire.buildings.items() if r <= 0}
        # A completed successor already carries its predecessors' effects (get_effects).
        replaced = self._upgrades.superseded_buildings(completed)
        boosters = find_boosters(empire.hex_map, empire.buildings, self._upgrades)
        boosted = building_boosters(empire.hex_map, boosters)
        empire.boost_cells = boost_by_cell(boosters)
        for iid in completed:
            if iid not in replaced:
                boost = sum(b.building_value for b in boosted.get(iid, []))
                effects = boost_building_effects(self._upgrades.get_effects(iid), boost)
                for key in BOOST_EFFECT_KEYS:
                    effects.pop(key, None)  # spatial, not empire-wide effects
                for key, value in effects.items():
                    empire.effects[key] = empire.effects.get(key, 0.0) + value
        for iid, remaining in empire.knowledge.items():
            if remaining <= 0:
                effects = self._upgrades.get_effects(iid)
                for key, value in effects.items():
                    empire.effects[key] = empire.effects.get(key, 0.0) + value
        for iid in empire.artifacts:
            effects = self._upgrades.get_effects(iid)
            for key, value in effects.items():
                empire.effects[key] = empire.effects.get(key, 0.0) + value
        # Apply era-specific effects from game config
        era_effects_all = getattr(self._gc, "era_effects", {})
        era_key = self.get_current_era(empire)
        era_fx = era_effects_all.get(era_key, {})
        for key, value in era_fx.items():
            empire.effects[key] = empire.effects.get(key, 0.0) + value
        # Apply end-rally global effects if active
        if self._gc is not None:
            from gameserver.engine.global_state import is_end_rally_active
            if is_end_rally_active(self._gc):
                for key, value in self._gc.end_rally_effects.items():
                    empire.effects[key] = empire.effects.get(key, 0.0) + value
        # Bake game.yaml base for ruler_artifact_steal_bonus so ruler skill effects stack on top
        if self._gc is not None:
            base_ruler_steal = getattr(self._gc, "ruler_artifact_steal_bonus", 0.0)
            if base_ruler_steal:
                empire.effects["ruler_artifact_steal_bonus"] = (
                    empire.effects.get("ruler_artifact_steal_bonus", 0.0) + base_ruler_steal
                )
        # Apply ruler skill effects
        for key, value in self.get_ruler_effects(empire).items():
            empire.effects[key] = empire.effects.get(key, 0.0) + value
        # Apply ally ruler bonus effects (from mutually-allied partners' rulers)
        for key, value in self.get_ally_effects(empire).items():
            empire.effects[key] = empire.effects.get(key, 0.0) + value
        # Apply trophy effects from empire state
        for iid in empire.trophies:
            effects = self._upgrades.get_effects(iid)
            for key, value in effects.items():
                empire.effects[key] = empire.effects.get(key, 0.0) + value
        self._recalculate_max_life(empire)
        log.info("Empire %d: recalculated effects → %s", empire.uid, empire.effects)

    # Keys that are one-shot payouts on skill-up — must not be stored in empire.effects
    _RULER_LUMP_SUM_KEYS = frozenset({
        "gold_lump_sum_on_skill_up",
        "culture_lump_sum_on_skill_up",
    })

    def get_ruler_effects(self, empire: Empire) -> dict[str, float]:
        """Return the combined effects from the empire's ruler skills.

        One-shot lump-sum keys are excluded — they are paid out immediately
        in the skill-up handler and must not accumulate in empire.effects.
        """
        ruler_type = empire.ruler.type
        if not ruler_type or ruler_type not in self._rulers:
            return {}
        ruler = self._rulers[ruler_type]
        result: dict[str, float] = {}
        for skill in ("q", "w", "e", "r"):
            level = int(getattr(empire.ruler, skill) or 0)
            if level <= 0:
                continue
            levels: list[dict[str, Any]] = ruler.get(skill, [])
            if level > len(levels):
                continue
            for key, value in levels[level - 1].items():
                if key in self._RULER_LUMP_SUM_KEYS:
                    continue
                result[key] = result.get(key, 0.0) + float(value)
        return result

    def get_ally_effects(self, empire: Empire) -> dict[str, float]:
        """Return the combined `ally_effects` granted by each mutually-allied partner's ruler.

        Each allied partner's ruler contributes its flat `ally_effects` dict
        (defined in rulers.yaml) to this empire — independent of that ruler's
        skill levels. Stacks additively across multiple allies.
        """
        result: dict[str, float] = {}
        for ally_uid in empire.allied_uids:
            ally = self._empires.get(ally_uid)
            if ally is None:
                continue
            ruler_type = ally.ruler.type
            if not ruler_type or ruler_type not in self._rulers:
                continue
            ally_effects = self._rulers[ruler_type].get("ally_effects") or {}
            for key, value in ally_effects.items():
                result[key] = result.get(key, 0.0) + float(value)
        return result

    def get_max_alliances(self, empire: Empire) -> int:
        """Return how many simultaneous mutual alliance partners this empire may have.

        Currently a flat global cap from game.yaml (`max_alliances`, default 1).
        Future: buildings/knowledge/trophies could raise this per-empire via an
        effect offset (e.g. `empire.get_effect("max_alliances_offset", 0.0)`,
        added to the base here) once such content exists.
        """
        base = getattr(self._gc, "max_alliances", 1)
        return int(base + empire.get_effect("max_alliances_offset", 0.0))

    def _recalculate_max_life(self, empire: Empire) -> None:
        """Update empire.max_life based on the max_life_modifier effect."""
        base = getattr(self._gc, "starting_max_life", 10.0)
        empire.max_life = base + empire.effects.get("max_life_modifier", 0.0)

    # -- Actions ---------------------------------------------------------

    def build_item(self, empire: Empire, iid: str) -> Optional[str]:
        """Start building/researching an item. Returns error message or None.

        Validates requirements, deducts costs, and enqueues the item.
        If another item is already in the queue, it is paused (progress saved)
        and the new item takes over.
        Buildings go to ``build_queue``, knowledge to ``research_queue``.
        """
        item = self._upgrades.get(iid)
        if item is None:
            return f"Unknown item: {iid}"

        # Build completed set for requirement check
        completed: set[str] = set()
        for k, v in empire.buildings.items():
            if v <= 0:
                completed.add(k)
        for k, v in empire.knowledge.items():
            if v <= 0:
                completed.add(k)
        completed.update(empire.artifacts)

        from gameserver.models.items import ItemType

        # A building that has been started was paid for and placed: requirements are only
        # checked at its first start, never when resuming (its predecessor may be gone).
        resuming = item.item_type == ItemType.BUILDING and iid in empire.buildings
        if not resuming and not self._upgrades.check_requirements(iid, completed):
            return f"Requirements not met for {iid}"

        # Check excludes: block if this item or any completed item mutually excludes the other
        for excl_iid in item.excludes:
            if excl_iid in completed:
                return f"Cannot build {iid}: excluded by completed item {excl_iid}"
        for comp_iid in completed:
            comp_item = self._upgrades.get(comp_iid)
            if comp_item and iid in comp_item.excludes:
                return f"Cannot build {iid}: excluded by completed item {comp_iid}"

        if item.item_type == ItemType.BUILDING:
            if iid in empire.buildings and empire.buildings[iid] <= 0:
                return f"Building {iid} already completed"
            # Check if building is starting for the first time (costs only paid once)
            is_new_start = iid not in empire.buildings
            # Deduct costs only on first start
            if is_new_start:
                for res, cost in item.costs.items():
                    actual_cost = self.building_gold_cost(empire, item) if res == "gold" else cost
                    current = empire.resources.get(res, 0.0)
                    if current < actual_cost:
                        return f"Not enough {res} (need {actual_cost:.1f}, have {current:.1f})"
                for res, cost in item.costs.items():
                    actual_cost = self.building_gold_cost(empire, item) if res == "gold" else cost
                    empire.resources[res] -= actual_cost
                    self._telemetry.spend(empire.uid, "building", actual_cost, key=iid, resource=res)
            # Enqueue (replace current build queue item)
            # Only set effort if not already started (not in dict or already completed)
            if is_new_start:
                empire.buildings[iid] = float(item.effort)
            if item.effort > 0:
                empire.build_queue = iid
            log.info("Empire %d: started building %s (effort=%s)", empire.uid, iid, item.effort)

        elif item.item_type == ItemType.KNOWLEDGE:
            if iid in empire.knowledge and empire.knowledge[iid] <= 0:
                return f"Knowledge {iid} already completed"
            # Check if research is starting for the first time (costs only paid once)
            is_new_start = iid not in empire.knowledge
            # Deduct costs only on first start
            if is_new_start:
                for res, cost in item.costs.items():
                    current = empire.resources.get(res, 0.0)
                    if current < cost:
                        return f"Not enough {res} (need {cost}, have {current:.1f})"
                for res, cost in item.costs.items():
                    empire.resources[res] -= cost
                    self._telemetry.spend(empire.uid, "knowledge", cost, key=iid, resource=res)
            # Enqueue (replace current research queue item)
            # Only set effort if not already started (not in dict or already completed)
            if is_new_start:
                cost_mod = max(0.0, 1.0 - empire.get_effect("research_effort_modifier", 0.0))
                empire.knowledge[iid] = float(item.effort) * cost_mod
            if item.effort > 0:
                empire.research_queue = iid
            log.info("Empire %d: started research %s (effort=%s)", empire.uid, iid, item.effort)

        else:
            return f"Cannot build item of type {item.item_type.value}"

        return None

    def place_structure(self, empire: Empire, iid: str, q: int, r: int) -> Optional[str]:
        """Place a structure on the map. Returns error message or None."""
        # TODO: implement
        pass

    def remove_structure(self, empire: Empire, sid: int) -> Optional[str]:
        """Remove a structure from the map. Returns error message or None."""
        # TODO: implement
        pass

    def upgrade_citizen(self, empire: Empire) -> Optional[str]:
        """Add one new citizen in round-robin order (artist → merchant → scientist).

        The 3rd citizen results in a 1/1/1 distribution.
        Returns error message or None.
        """
        # Migrate any legacy free citizens to artist
        if empire.citizens.get("free", 0) > 0:
            empire.citizens["artist"] = empire.citizens.get("artist", 0) + empire.citizens.pop("free")
        n = sum(empire.citizens.values())
        price = self.citizen_price_for(empire, n + 1)
        if empire.resources.get("culture", 0.0) < price:
            return f"Not enough culture (need {price:.1f}, have {empire.resources.get('culture', 0.0):.1f})"
        _roles = ["artist", "merchant", "scientist"]
        role = _roles[n % len(_roles)]
        empire.citizens[role] = empire.citizens.get(role, 0) + 1
        return None

    def _citizen_price(self, i: int) -> float:
        p = self._gc.prices.citizen
        return float(p.u + (i * p.y) * (i + p.z) ** p.v)

    def citizen_price_for(self, empire: Empire, i: int) -> float:
        """Citizen price with empire's citizen_cost_modifier and free_citizens_offset applied.

        free_citizens_offset (N) reduces the citizen count the price is based on:
        the i-th citizen costs what the (i - N)-th would. Never below the first citizen.
        """
        free = empire.get_effect("free_citizens_offset", 0.0)
        index = max(1, i - int(free))
        discount = empire.get_effect("citizen_cost_modifier", 0.0)
        return self._citizen_price(index) * max(0.0, 1.0 - discount)

    def building_gold_cost(self, empire: Empire, item: Any) -> float:
        """Gold cost of a building with empire's building_cost_modifier applied."""
        discount = self.discount(empire, "building_cost_modifier")
        return float(item.costs.get("gold", 0.0)) * max(0.0, 1.0 - discount)

    def tile_price_for(self, empire: Empire, i: int) -> float:
        """Tile price with empire's tile_cost_modifier applied."""
        discount = self.discount(empire, "tile_cost_modifier")
        return self._tile_price(i) * max(0.0, 1.0 - discount)

    def discount(self, empire: Empire, key: str) -> float:
        """A price discount effect, capped at ``max_discount``."""
        cap = self._gc.max_discount if self._gc else 1.0
        return min(cap, empire.get_effect(key, 0.0))

    def wave_price_for(self, empire: Empire, i: int) -> float:
        """Wave price with empire's wave_cost_modifier applied."""
        discount = self.discount(empire, "wave_cost_modifier")
        return self._wave_price(i) * max(0.0, 1.0 - discount)

    def wave_era_price_for(self, empire: Empire, era_index: int) -> float:
        """Wave era upgrade price with empire's wave_era_cost_modifier applied."""
        discount = self.discount(empire, "wave_era_cost_modifier")
        return self._wave_era_price(era_index) * max(0.0, 1.0 - discount)

    def effective_citizen_effect(self, empire: Empire) -> float:
        """citizen_effect scaled by empire's citizen_effect_modifier."""
        return self._citizen_effect + empire.get_effect("citizen_effect_modifier", 0.0)

    def building_gold_modifier(self, empire: Empire) -> float:
        """Gold modifier from ``gold_modifier_per_building`` × completed buildings."""
        per_building = empire.get_effect("gold_modifier_per_building", 0.0)
        if not per_building:
            return 0.0
        built = sum(1 for remaining in empire.buildings.values() if remaining <= 0)
        return built * per_building

    @staticmethod
    def _sigmoid(i: int, maxv: float, minv: float, spread: float, steep: float) -> float:
        import math
        return minv + (maxv - minv) / (1 + math.exp((-7 * i) / spread + steep))

    def _tile_price(self, i: int) -> float:
        p = self._gc.prices.tile
        return float(p.u + (i * p.y) * (i + p.z) ** p.v)

    def _wave_price(self, i: int) -> float:
        p = self._gc.prices.wave
        return float(p.u + (i * p.y) * (i + p.z) ** p.v)

    def _critter_slot_price(self, i: int) -> float:
        p = self._gc.prices.critter_slot
        return float(p.u + (i * p.y) * (i + p.z) ** p.v)

    def critter_slot_price_for(self, empire: Empire, i: int) -> float:
        """Critter slot price with empire's wave_slot_cost_modifier applied."""
        discount = self.discount(empire, "wave_slot_cost_modifier")
        return self._critter_slot_price(i) * max(0.0, 1.0 - discount)

    def _army_price(self, i: int) -> float:
        p = self._gc.prices.army
        return float(p.u + (i * p.y) * (i + p.z) ** p.v)

    def ruler_xp_for_level(self, level: int) -> float:
        """XP required to reach `level` from level-1. Uses powerDecay formula."""
        if self._gc is None:
            return float(level * 100)
        p = self._gc.prices.ruler_xp
        n = level - 1
        return float(p.u + (n * p.y) * (n + p.z) ** p.v)

    def ruler_level_from_xp(self, xp: float, max_level: int = 18) -> int:
        """Derive ruler level from total accumulated XP."""
        level = 1
        cumulative = 0.0
        for lvl in range(2, max_level + 2):
            cumulative += self.ruler_xp_for_level(lvl)
            if xp < cumulative:
                break
            level = lvl
        return min(level, max_level)

    def _wave_era_price(self, era_index: int) -> float:
        costs = self._gc.prices.wave_era_costs
        if era_index < len(costs):
            return float(costs[era_index])
        return float(costs[-1])

    def army_cumulative_cost_for(self, army: Any, empire: "Empire") -> float:
        """Return the intrinsic gold value of a single army.

        Sums: all wave purchases + all slot upgrades + all era upgrades.
        Excludes the army creation cost (position-dependent, not intrinsic).
        Uses the empire's current effect modifiers so discounts are reflected.
        """
        base_slots = int(self._gc.prices.base_wave_slots) if self._gc and hasattr(self._gc.prices, "base_wave_slots") else 1
        total = 0.0
        for wave_idx, wave in enumerate(army.waves):
            total += self.wave_price_for(empire, wave_idx)
            purchased_slots = max(0, int(wave.slots) - base_slots)
            for slot_i in range(purchased_slots):
                total += self.critter_slot_price_for(empire, slot_i)
            for era_i in range(int(wave.max_era)):
                total += self.wave_era_price_for(empire, era_i)

        return round(total, 2)

    def army_cumulative_cost(self, empire: "Empire") -> float:
        """Return the total gold spent across all armies of the empire."""
        return round(sum(self.army_cumulative_cost_for(a, empire) for a in empire.armies), 2)

    def _item_upgrade_price(self, empire: Empire, iid: str, stat: str) -> float:
        """Cost to upgrade `stat` of item `iid` by one level.

        Base cost comes from game.yaml item_upgrade_base_costs, indexed by the item's era.
        Formula: base_cost × (total_existing_upgrades_on_iid + 1)^2
        So the first upgrade costs base_cost, second 4×, third 9×, etc.
        """
        era_idx = self._item_era_index.get(iid, 0)
        costs_list = self._gc.item_upgrade_base_costs if self._gc else []
        base_cost = costs_list[era_idx] if era_idx < len(costs_list) else (costs_list[-1] if costs_list else 0.0)
        iid_upgrades = empire.item_upgrades.get(iid, {})
        total_levels = sum(iid_upgrades.values())
        cost = base_cost * (total_levels + 1) ** 2
        # Exclude end-rally effects from workshop discount — end rally should not affect upgrade prices
        rally_modifier = 0.0
        if self._gc is not None:
            from gameserver.engine.global_state import is_end_rally_active
            if is_end_rally_active(self._gc):
                rally_modifier = float(self._gc.end_rally_effects.get("workshop_cost_modifier", 0.0))
        cap = self._gc.max_discount if self._gc else 1.0
        discount = 1.0 - min(cap, empire.get_effect("workshop_cost_modifier", 0.0) - rally_modifier)
        return cost * discount

    def change_citizens(self, empire: Empire, distribution: dict[str, int]) -> Optional[str]:
        """Redistribute citizens among roles. Returns error message or None.
        
        Args:
            empire: Target empire
            distribution: Dict like {'merchant': 2, 'scientist': 1, 'artist': 3}
                         Total must equal current total.
        
        Returns:
            Error message if validation fails, None on success.
        """
        # Valid citizen roles
        valid_roles = {"merchant", "scientist", "artist"}

        # Migrate any legacy free citizens to artist first
        if empire.citizens.get("free", 0) > 0:
            empire.citizens["artist"] = empire.citizens.get("artist", 0) + empire.citizens.pop("free")

        # Get current total (exclude free if still present from old state)
        current_total = sum(v for k, v in empire.citizens.items() if k != "free")
        
        # Validate all keys are valid roles
        for role in distribution.keys():
            if role not in valid_roles:
                return f"Invalid citizen role: {role}"
        
        # Validate all values are non-negative
        for role, count in distribution.items():
            if not isinstance(count, int) or count < 0:
                return f"Citizen count must be non-negative integer: {role}={count}"
        
        # Validate total matches exactly
        new_total = sum(distribution.values())
        if new_total != current_total:
            return f"Total must equal current citizens (expected {current_total}, got {new_total})"
        
        # Apply new distribution (no free citizens)
        empire.citizens = {k: v for k, v in distribution.items()}
        return None


