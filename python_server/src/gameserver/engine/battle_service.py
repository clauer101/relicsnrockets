"""Battle service — real-time tower-defense battle simulation.

Runs each battle as an independent asyncio task with ~15ms tick rate.

Tick order (must be preserved):
1. step_critters  — movement along hex path + burn tick; marks reached_goal
2. step_towers    — acquire targets + fire (skips reached_goal critters)
3. step_shots     — decrement flight time, apply damage on arrival;
                    can still kill reached_goal critters at the gate
4. flush_reached  — apply castle damage or critter_died for reached critters
5. step_armies    — wave timers + critter spawning
6. broadcast      — send delta to observers (throttled to 250ms)

Architecture (Java-equivalent):
  Server computes movement & combat; sends delta events every 250ms.
  Client receives critter paths + speed and autonomously animates them.
  Only events (spawn / die / finish / shot) are sent — no position spam.

Provides deterministic tick function for testing (explicit dt_ms).
"""

from __future__ import annotations

import asyncio
import logging
import random
import time
from collections import deque
from typing import TYPE_CHECKING, Any, Callable, Awaitable

from gameserver.models.critter import Critter
from gameserver.engine.empire_service import ruler_critter_stats
from gameserver.models.hex import HexCoord
from gameserver.models.shot import Shot
from gameserver.util.sprites import sprite_key
from gameserver.engine.hex_pathfinding import critter_hex_pos, hex_world_distance
from gameserver.engine.critter_stats import upgraded_critter_stats
from gameserver.engine.building_boost import boost_shot_effects
from gameserver.engine.structure_stats import upgrade_multipliers, upgraded_effects

# Visual shot type constants (sent to client for rendering only)
_VISUAL_NORMAL = 0
_MAX_DRIFT_TILES = 0.05  # resend a position when the client's own computation is off by more

_VISUAL_SLOW   = 1
_VISUAL_BURN   = 2
_VISUAL_SPLASH = 3

def _shot_visual_type(effects: dict[str, Any]) -> int:
    """Derive a visual shot-type integer from the effects dict (for client rendering only)."""
    if "splash_radius" in effects:
        return _VISUAL_SPLASH
    if "burn_dps" in effects or "burn_duration" in effects:
        return _VISUAL_BURN
    if "slow_duration" in effects or "slow_ratio" in effects:
        return _VISUAL_SLOW
    return _VISUAL_NORMAL

if TYPE_CHECKING:
    from gameserver.models.battle import BattleState
    from gameserver.models.empire import Empire
    from gameserver.models.army import Army
    from gameserver.models.structure import Structure

log = logging.getLogger(__name__)

# Next unique critter instance id (global counter)
_next_cid: int = 1


def _new_cid() -> int:
    global _next_cid
    cid = _next_cid
    _next_cid += 1
    return cid


# ── Hex-path BFS ────────────────────────────────────────────

def find_hex_path(
    start: tuple[int, int],
    end: tuple[int, int],
    passable: set[tuple[int, int]],
) -> list[HexCoord]:
    """BFS shortest path on hex grid. Returns list of HexCoord including start+end."""
    queue: deque[tuple[tuple[int, int], list[tuple[int, int]]]] = deque()
    queue.append((start, [start]))
    visited = {start}

    _dirs = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)]

    while queue:
        (q, r), path = queue.popleft()
        if (q, r) == end:
            return [HexCoord(pq, pr) for pq, pr in path]
        for dq, dr in _dirs:
            nq, nr = q + dq, r + dr
            if (nq, nr) not in visited and (nq, nr) in passable:
                visited.add((nq, nr))
                queue.append(((nq, nr), path + [(nq, nr)]))
    return []


class BattleService:
    """Service that runs and manages tower-defense battles.

    Uses a send_fn callback for network I/O so the service stays
    decoupled from the WebSocket server.
    """

    def __init__(
        self,
        items: list[Any] | dict[str, Any] | None = None,
        gc: Any = None,
        rulers: "dict[str, Any] | None" = None,
    ) -> None:
        """Initialize battle service.

        Args:
            items: List or dict of ItemDetails for looking up critter stats.
            gc: GameConfig instance for upgrade definitions.
            rulers: Ruler config dict (from _load_rulers) for ruler critter spawning.
        """
        if items is None:
            self._items_by_iid = {}
        elif isinstance(items, dict):
            self._items_by_iid = items
        else:
            self._items_by_iid = {item.iid: item for item in items}
        self._gc = gc
        self._rulers: dict[str, Any] = rulers or {}
        if self._rulers:
            log.debug("[BattleService] rulers loaded: %s", list(self._rulers.keys()))
        else:
            log.debug("[BattleService] no rulers loaded — ruler waves will fall back to generic critter stats")

    def _get_wave_critter_slot_cost(self, wave: Any) -> float:
        """Return the slot cost for the next critter of this wave."""
        if wave.iid in self._rulers:
            # Ruler occupies all remaining slots so exactly one spawns per wave.
            return float(max(wave.slots, 999.0))
        item = self._items_by_iid.get(wave.iid)
        if item is not None and getattr(item, "is_boss", False):
            # Bosses occupy all remaining slots so exactly one spawns per wave,
            # regardless of the item's own (balance-tuned) slots value.
            return float(max(wave.slots, 999.0))
        return max(0.1, float(getattr(item, "slots", 1.0) or 1.0))

    def _mark_wave_complete_if_blocked(self, wave: Any) -> bool:
        """Mark a wave complete when its remaining slots cannot fit another critter.
        
        Always lets the first critter through regardless of slot cost.
        """
        if wave.num_critters_spawned >= wave.slots:
            return True

        remaining_slots = wave.slots - wave.num_critters_spawned
        if remaining_slots <= 0:
            wave.num_critters_spawned = wave.slots
            wave.next_critter_ms = 0
            return True

        # If nothing has been spawned yet, never block — guarantee at least one critter.
        if wave.num_critters_spawned == 0:
            return False

        critter_slot_cost = self._get_wave_critter_slot_cost(wave)
        if critter_slot_cost > remaining_slots:
            log.debug(
                "[SPAWN] Wave %d completed early: remaining_slots=%.2f cannot fit critter %s (cost=%.2f)",
                wave.wave_id,
                remaining_slots,
                wave.iid,
                critter_slot_cost,
            )
            wave.num_critters_spawned = wave.slots
            wave.next_critter_ms = 0
            return True

        return False

    # ── Main loop ──────────────────────────────────────────────

    async def run_battle(
        self,
        battle: BattleState,
        send_fn: Callable[[int, dict[str, Any]], Awaitable[bool]],
        broadcast_interval_ms: float = 250.0,
    ) -> None:
        """Run a battle to completion as an asyncio task.

        Args:
            battle: Mutable battle state.
            send_fn: Async callable (uid, data_dict) -> bool used to
                     push messages to connected clients.
            broadcast_interval_ms: Network broadcast interval in milliseconds
                                   (from game.yaml configuration).
        """
        battle.broadcast_interval_ms = broadcast_interval_ms
        battle.broadcast_timer_ms = broadcast_interval_ms

        # Speedup makes the simulation advance N× more game time per wall-clock
        # second (same mechanism as the global game loop). The frontend is not
        # speedup-aware: it just receives whatever frames the sim produces, so a
        # sped-up battle simply plays out faster for live observers.
        speedup = max(float(self._gc.speedup_factor), 0.01) if self._gc else 1.0

        if battle.loop_running:
            log.warning("[battle_loop] bid=%d already has a running loop — ignoring duplicate start", battle.bid)
            return
        battle.loop_running = True

        log.info("[battle_loop] Starting battle (bid=%d, defender=%d, attackers=%s, speedup=%.2fx)",
                 battle.bid, battle.defender.uid if battle.defender else None,
                 battle.attacker_uids, speedup)

        last = time.monotonic()
        while battle.keep_alive:
            now = time.monotonic()
            dt_ms = (now - last) * 1000.0 * speedup
            last = now

            self.tick(battle, dt_ms)

            # The finishing tick is always sent: it carries the last hits and the final life
            if battle.should_broadcast() or battle.is_finished:
                await self._broadcast(battle, send_fn)
                battle.reset_broadcast()

            if battle.is_finished:
                break  # Caller (_run_battle_task) sends summary after computing loot

            await asyncio.sleep(0.015)

        battle.loop_running = False

    # ── Deterministic tick (also used by tests) ────────────────

    def tick(self, battle: BattleState, dt_ms: float) -> None:
        """Execute one deterministic battle tick.

        Tick order (critters move first so in-flight shots can intercept
        critters that reach the goal in the same tick):
        1. step_critters  — move + mark reached_goal (don't remove yet)
        2. step_towers    — fire at live critters (skips reached_goal)
        3. step_shots     — arriving shots can still kill reached_goal critters
        4. flush_reached  — apply castle damage or critter_died for reached
        5. step_armies    — spawn new critters
        """
        self._apply_ruler_auras(battle)
        self._step_critters(battle, dt_ms)
        self._step_towers(battle, dt_ms)
        self._step_shots(battle, dt_ms)
        self._flush_reached(battle)
        self._step_armies(battle, dt_ms)
        battle.elapsed_ms += dt_ms
        battle.broadcast_timer_ms -= dt_ms
        self._check_finished(battle)
        
        # Log active critter count periodically
        #if battle.elapsed_ms % 1000 < dt_ms:  # Every ~1 second
        #    log.info("[battle %d] Active critters: %d", battle.bid, len(battle.critters))

    # -- Shot resolution -------------------------------------------------

    def _step_shots(self, battle: BattleState, dt_ms: float) -> None:
        """Decrement flight time, apply damage/effects when shots arrive."""
        shots_to_remove = []
        
        for shot in battle.pending_shots:
            shot.flight_remaining_ms -= dt_ms
            if shot.flight_remaining_ms <= 0:
                self._apply_shot_damage(battle, shot)
                shots_to_remove.append(shot)

        # Remove resolved shots
        for shot in shots_to_remove:
            battle.pending_shots.remove(shot)
    
    def _apply_shot_damage(self, battle: BattleState, shot: Shot) -> None:
        """Apply damage and effects from a shot to its target critter."""
        critter = battle.critters.get(shot.target_cid)
        if not critter:
            log.debug("[SHOT] Shot %d->%d missed (target not found)", shot.source_sid, shot.target_cid)
            return

        # Apply base damage (reduced by armour, minimum 1; zero if tower has 0 base damage)
        has_burn = "burn_dps" in shot.effects or "burn_duration" in shot.effects
        eff_armour = critter.armour * (1.0 + critter.aura_armour_modifier)
        damage = max(1.0, shot.damage - eff_armour) if shot.damage > 0 else 0.0
        if damage > 0:
            health_before = critter.health
            critter.health -= damage
            critter.last_hit_sid = shot.source_sid
            effective_damage = min(damage, health_before)
            battle.tower_damage[shot.source_sid] = (
                battle.tower_damage.get(shot.source_sid, 0.0) + effective_damage
            )
        log.debug("[HIT] Critter cid=%d hit by sid=%d for %.1f damage (remaining health: %.1f)",
                  critter.cid, shot.source_sid, damage, critter.health)

        # Apply slow effect if effects dict contains slow keys
        if "slow_duration" in shot.effects or "slow_ratio" in shot.effects:
            slow_ratio       = float(shot.effects.get("slow_ratio", 0.5))
            slow_duration_ms = float(shot.effects.get("slow_duration", 2000.0))
            critter.slow_remaining_ms = slow_duration_ms
            critter.slow_speed = critter.speed * slow_ratio
            log.debug("[SLOW] Critter cid=%d slowed to %.2f hex/s for %.0fms",
                      critter.cid, critter.slow_speed, critter.slow_remaining_ms)

        # Apply burn effect if effects dict contains burn keys
        if has_burn:
            critter.burn_remaining_ms = float(shot.effects.get("burn_duration", 3000.0))
            critter.burn_dps          = float(shot.effects.get("burn_dps", 1.0))
            critter.burn_source_sid   = shot.source_sid
            log.debug("[BURN] Critter cid=%d burning for %.1f dps over %.0fms",
                      critter.cid, critter.burn_dps, critter.burn_remaining_ms)

        # Apply splash damage (and effects) to nearby critters
        if "splash_radius" in shot.effects and critter.path:
            splash_radius = float(shot.effects["splash_radius"])
            impact_q, impact_r = critter_hex_pos(critter.path, critter.path_progress)
            has_splash_slow = "slow_duration" in shot.effects or "slow_ratio" in shot.effects
            has_splash_burn = "burn_dps" in shot.effects or "burn_duration" in shot.effects
            for other_cid, other in list(battle.critters.items()):
                if other_cid == critter.cid or not other.path:
                    continue
                oq, or_ = critter_hex_pos(other.path, other.path_progress)
                dist = hex_world_distance(impact_q, impact_r, oq, or_)
                if dist <= splash_radius:
                    other_eff_armour = other.armour * (1.0 + other.aura_armour_modifier)
                    splash_dmg = max(1.0, shot.damage - other_eff_armour) if shot.damage > 0 else 0.0
                    other_health_before = other.health
                    other.health -= splash_dmg
                    other.last_hit_sid = shot.source_sid
                    battle.tower_damage[shot.source_sid] = (
                        battle.tower_damage.get(shot.source_sid, 0.0)
                        + min(splash_dmg, other_health_before)
                    )
                    if has_splash_slow:
                        other.slow_remaining_ms = float(shot.effects.get("slow_duration", 2000.0))
                        other.slow_speed = other.speed * float(shot.effects.get("slow_ratio", 0.5))
                    if has_splash_burn:
                        other.burn_remaining_ms = float(shot.effects.get("burn_duration", 3000.0))
                        other.burn_dps = float(shot.effects.get("burn_dps", 1.0))
                        other.burn_source_sid = shot.source_sid
                    log.debug("[SPLASH] Critter cid=%d hit for %.1f dmg (dist=%.2f, slow=%s, burn=%s)",
                              other_cid, splash_dmg, dist, has_splash_slow, has_splash_burn)

    # -- Critter movement ------------------------------------------------

    def _step_critters(self, battle: BattleState, dt_ms: float) -> None:
        """Move all critters, handle death, mark those that reach the goal.

        Critters that reach path_progress >= 1.0 are marked reached_goal=True
        but NOT removed here.  _flush_reached (called after _step_shots) handles
        removal so that in-flight shots from previous ticks can still intercept
        them at the castle gate.
        """
        for cid, critter in list(battle.critters.items()):
            if critter.reached_goal:
                # Already at the gate — will be flushed after shots resolve.
                # Check if a shot killed it between steps.
                if critter.health <= 0:
                    self._critter_died(battle, critter)
                continue

            # Move critter (if alive and still on path)
            if critter.health > 0 and critter.path_progress < 1.0:
                self._move_critter(battle, critter, dt_ms)

            # Check final state after movement
            if critter.health <= 0:
                self._critter_died(battle, critter)
            elif critter.path_progress >= 1.0:
                critter.reached_goal = True  # defer removal until after shots
                    


    def _move_critter(self, battle: BattleState, critter: Critter, dt_ms: float) -> None:
        """Move a critter along its path based on speed and effects.
        
        Updates critter.path_progress (normalized 0.0 to 1.0) based on:
        - Base speed (hex tiles per second)
        - Slow effects (reduces speed)
        - Time delta (dt_ms)
        - Path length normalization
        """
        if not critter.path or len(critter.path) < 2:
            return
        
        # Distance traveled in this tick (in hex tiles)
        dt_s = dt_ms / 1000.0
        distance = critter.effective_speed * dt_s
        
        # Normalize by path length to get progress in [0, 1]
        path_length = len(critter.path) - 1
        if path_length > 0:
            normalized_distance = distance / path_length
            critter.path_progress += normalized_distance
        
        # Clamp to valid range [0.0, 1.0]
        critter.path_progress = max(0.0, min(1.0, critter.path_progress))
        
        # Apply burn damage if burning
        if critter.burn_remaining_ms > 0:
            # Calculate actual burn time (might be less than dt_ms if effect expires)
            burn_time_ms = min(dt_ms, critter.burn_remaining_ms)
            burn_damage = critter.burn_dps * (burn_time_ms / 1000.0)

            health_before = critter.health
            critter.health = max(0, critter.health - burn_damage)
            critter.burn_remaining_ms -= dt_ms
            critter.burn_remaining_ms = max(0.0, critter.burn_remaining_ms)

            if burn_damage > 0:
                critter.last_hit_sid = critter.burn_source_sid
                battle.tower_damage[critter.burn_source_sid] = (
                    battle.tower_damage.get(critter.burn_source_sid, 0.0)
                    + min(burn_damage, health_before)
                )
                log.debug("[BURN] Critter %d takes %.1f burn damage (remaining: %.0fms)",
                          critter.cid, burn_damage, critter.burn_remaining_ms)
        
        # Decrement slow effect timer
        if critter.slow_remaining_ms > 0:
            critter.slow_remaining_ms -= dt_ms
            critter.slow_remaining_ms = max(0.0, critter.slow_remaining_ms)
            
        

    # -- Tower targeting & firing ----------------------------------------

    def _step_towers(self, battle: BattleState, dt_ms: float) -> None:
        """Towers acquire targets and fire shots."""
        defender = battle.defender
        su = self._gc.structure_upgrades if self._gc else None
        item_upgrades = defender.item_upgrades if defender else {}
        # Critter positions do not change while towers fire, so one snapshot serves all towers.
        candidates = self._target_candidates(battle)

        for sid, structure in battle.structures.items():
            # Per-IID upgrade levels for this tower
            upg = upgrade_multipliers(su, item_upgrades.get(structure.iid, {}))
            damage_mult = upg.damage
            range_mult  = upg.range
            reload_mult = upg.reload

            # Apply aura debuffs from rulers
            damage_mult *= (1.0 - structure.aura_damage_modifier)
            reload_mult *= (1.0 - structure.aura_reload_modifier)

            # Boost of neighboring buildings on the tower's tile
            boost = defender.boost_cells.get((structure.position.q, structure.position.r), 0.0) if defender else 0.0
            damage_mult *= 1.0 + boost
            reload_mult *= 1.0 + boost

            # Decrement reload timer (reload upgrade speeds up reload)
            if structure.reload_remaining_ms > 0:
                structure.reload_remaining_ms -= dt_ms * reload_mult

            # Check if tower is ready to fire
            if structure.reload_remaining_ms <= 0:
                effective_range = structure.range * range_mult
                target = self._find_target(structure, candidates, range_override=effective_range)

                if target:
                    cq, cr = critter_hex_pos(target.path, target.path_progress)
                    distance = hex_world_distance(
                        float(structure.position.q), float(structure.position.r), cq, cr
                    )
                    flight_time_ms = (distance / structure.shot_speed) * 1000.0 if structure.shot_speed > 0 else 0.0

                    # Apply effect_duration and effect_value upgrades to shot effects
                    shot_effects = boost_shot_effects(upgraded_effects(structure.effects, upg), boost)

                    shot = Shot(
                        damage=structure.damage * damage_mult,
                        target_cid=target.cid,
                        source_sid=sid,
                        effects=shot_effects,
                        flight_remaining_ms=flight_time_ms,
                        origin=structure.position,
                    )
                    
                    # Add to pending shots
                    battle.pending_shots.append(shot)
                    battle.new_shots.append(shot)
                    
                    # Update tower state
                    structure.focus_cid = target.cid
                    structure.reload_remaining_ms = structure.reload_time_ms
                    
                    log.debug("[SHOT] Tower sid=%d fired at critter cid=%d (distance=%.1f, flight_time=%.0fms)",
                             sid, target.cid, distance, flight_time_ms)
    
    def _target_candidates(self, battle: BattleState) -> list[tuple[Critter, float, float]]:
        """Critters that can be targeted, each with its interpolated hex position.

        Build once per tick with the positions the critters have at that moment;
        _find_target reads this snapshot instead of recomputing positions per tower.
        """
        return [
            (critter, *critter_hex_pos(critter.path, critter.path_progress))
            for critter in battle.critters.values()
            if critter.path and not critter.reached_goal
        ]

    def _find_target(self, structure: Structure,
                     candidates: list[tuple[Critter, float, float]],
                     range_override: float | None = None) -> Critter | None:
        """Find a critter within range using the structure's targeting strategy.

        Strategies:
          first  — most-advanced critter (highest path_progress, closest to finish)
          last   — least-advanced critter (lowest path_progress, furthest from spawn)
          random — random critter among those in range

        Args:
            candidates: Snapshot from _target_candidates for the current tick.
            range_override: If set, use this range instead of structure.range
                            (used when range_modifier effect is active).
        """
        in_range: list[Critter] = []

        tq, tr = float(structure.position.q), float(structure.position.r)
        effective_range = range_override if range_override is not None else structure.range

        for critter, cq, cr in candidates:
            # Check if in range (continuous hex-world distance)
            distance = hex_world_distance(tq, tr, cq, cr)
            if distance <= effective_range:
                in_range.append(critter)

        if not in_range:
            return None

        strategy = structure.select
        if strategy == "last":
            return min(in_range, key=lambda c: c.path_progress)
        if strategy == "random":
            return random.choice(in_range)
        # default: "first" — highest path_progress
        return max(in_range, key=lambda c: c.path_progress)

    def _flush_reached(self, battle: BattleState) -> None:
        """Process critters marked reached_goal after shots have been applied.

        Called after _step_shots so that in-flight shots had a chance to kill
        critters at the gate before they deal castle damage.
        """
        for critter in list(battle.critters.values()):
            if not critter.reached_goal:
                continue
            if critter.health <= 0:
                self._critter_died(battle, critter)
            else:
                self._critter_finished(battle, critter)

    # -- Army wave dispatch ---------

    def describe_wave(self, w: Any) -> tuple[str, int]:
        """Display name of a wave's critter and how many of them the wave spawns."""
        ruler_cfg = self._rulers.get(w.iid)
        if ruler_cfg is not None:
            return ruler_cfg.get("name", w.iid), 1
        item = self._items_by_iid.get(w.iid)
        critter_name = item.name if item else w.iid
        return critter_name, max(1, round(w.slots / self._get_wave_critter_slot_cost(w)))

    def build_upcoming_waves(self, armies: "dict[Any, Any]") -> list[dict[str, Any]]:
        """Return sorted list of next unstarted waves across all armies with eta_ms.

        ``armies`` is keyed by attack_id (as in ``BattleState.armies``).
        """
        upcoming: list[dict[str, Any]] = []
        for attack_id, army in armies.items():
            total_waves = len(army.waves)
            for i, w in enumerate(army.waves):
                if w.num_critters_spawned >= w.slots:
                    continue  # fully spent
                if w.num_critters_spawned > 0:
                    continue  # active wave, currently spawning
                critter_name, critter_count = self.describe_wave(w)
                ruler_cfg = self._rulers.get(w.iid)
                animation = (ruler_cfg.get("animation") if ruler_cfg is not None
                             else getattr(self._items_by_iid.get(w.iid), "animation", ""))
                upcoming.append({
                    "attack_id": attack_id,
                    "army_uid": army.uid,
                    "army_name": army.name,
                    "wave_index": i + 1,
                    "total_waves": total_waves,
                    "iid": w.iid,
                    "critter_name": critter_name,
                    "critter_count": critter_count,
                    "animation": animation or "",
                    "eta_ms": round(max(0.0, w.next_critter_ms)),
                })
        upcoming.sort(key=lambda e: e["eta_ms"])
        return upcoming

    def _get_critter_spawn_interval(self, critter_iid: str) -> float:
        """Get spawn interval (time_between_ms) for a critter type.
        
        Args:
            critter_iid: Critter item ID.
            
        Returns:
            Spawn interval in milliseconds (default 500ms if not found).
        """
        item = self._items_by_iid.get(critter_iid)
        if item and hasattr(item, 'time_between_ms'):
            return float(item.time_between_ms)
        return 500.0  # Fallback default
    
    def _get_wave_interval(self, army: Army) -> float:
        """Get interval between waves (wave_start_ms) for a wave."""
        return 10000.0  # Fallback default

    def _make_critter_from_item(self, iid: str, path: list[Any], path_progress: float = 0.0,
                                attacker_item_upgrades: "dict[str, Any] | None" = None) -> Critter:
        """Create a Critter from item config, placing it at path_progress."""
        item = self._items_by_iid.get(iid)
        health = getattr(item, 'health', 1.0) if item else 1.0
        speed  = getattr(item, 'speed', 0.15) if item else 0.15
        armour = getattr(item, 'armour', 0.0) if item else 0.0

        cu = self._gc.critter_upgrades if self._gc else None
        if cu and attacker_item_upgrades:
            up = upgraded_critter_stats(cu, attacker_item_upgrades.get(iid, {}), health, speed, armour)
            health, speed, armour = up.health, up.speed, up.armour

        return Critter(
            cid=_new_cid(),
            iid=iid,
            path=path,
            path_progress=path_progress,
            health=health,
            max_health=health,
            speed=speed,
            armour=armour,
            scale=getattr(item, 'scale_factor', 1.0) if item else 1.0,
            sprite_y_offset=getattr(item, 'sprite_y_offset', 0.0) if item else 0.0,
            sprite_key=sprite_key(getattr(item, 'animation', '') or '') if item else '',
            value=getattr(item, 'value', getattr(item, 'health', 1.0) if item else 1.0) if item else 1.0,
            damage=getattr(item, 'critter_damage', 1.0) if item else 1.0,
            slots=max(1, int(getattr(item, 'slots', 1) or 1)) if item else 1,
            spawn_on_death=dict(getattr(item, 'spawn_on_death', None) or {}),
        )

    def _make_ruler_critter(
        self,
        ruler_iid: str,
        ruler_level: int,
        path: list[Any],
        ruler_cfg: "dict[str, Any]",
        aura_choice: str = "",
    ) -> Critter:
        """Create a Critter from ruler config, scaling stats by ruler level."""
        stats = ruler_critter_stats(
            ruler_cfg, ruler_level,
            aura_effects=dict(self._gc.ruler_aura_effects),
            curve=self._gc.ruler_level_curve,
        )
        health = stats["health"]
        ruler_sprite = sprite_key(stats.get("animation") or "")
        sprite_iid = ruler_sprite or f"RULER_{ruler_iid}"
        all_aura_effects: dict[str, float] = dict(stats.get("aura_effects") or {})
        if aura_choice and aura_choice in all_aura_effects:
            active_aura_effects = {aura_choice: all_aura_effects[aura_choice]}
        else:
            active_aura_effects = {}
        return Critter(
            cid=_new_cid(),
            iid=sprite_iid,
            path=path,
            path_progress=0.0,
            health=health,
            max_health=health,
            speed=stats["speed"],
            armour=stats["armour"],
            scale=stats["scale"],
            sprite_y_offset=stats["sprite_y_offset"],
            sprite_key=ruler_sprite,
            value=stats["value"],
            damage=stats["damage"],
            spawn_on_death={},
            is_ruler=True,
            aura_radius=stats.get("aura_radius", 0.0),
            aura_effects=active_aura_effects,
        )

    def _apply_ruler_auras(self, battle: BattleState) -> None:
        """Reset and recompute aura modifiers for all critters and structures."""
        # Reset transient aura state
        for critter in battle.critters.values():
            critter.in_aura = False
            critter.aura_speed_modifier = 0.0
            critter.aura_armour_modifier = 0.0
        for structure in battle.structures.values():
            structure.aura_damage_modifier = 0.0
            structure.aura_reload_modifier = 0.0

        # Apply aura effects from each live ruler
        for ruler in battle.critters.values():
            if not ruler.is_ruler or ruler.health <= 0 or ruler.reached_goal:
                continue
            radius = ruler.aura_radius
            if radius <= 0.0:
                continue
            effects = ruler.aura_effects
            rq, rr = critter_hex_pos(ruler.path, ruler.path_progress)

            # Buff nearby critters
            inc_armour = effects.get("increase_armour_modifier", 0.0)
            inc_speed = effects.get("increase_critter_speed", 0.0)
            if inc_armour > 0.0 or inc_speed > 0.0:
                for critter in battle.critters.values():
                    if critter.cid == ruler.cid or not critter.path:
                        continue
                    cq, cr = critter_hex_pos(critter.path, critter.path_progress)
                    if hex_world_distance(rq, rr, cq, cr) <= radius:
                        critter.in_aura = True
                        critter.aura_armour_modifier += inc_armour
                        critter.aura_speed_modifier += inc_speed

            # Debuff nearby towers
            slow_tower = effects.get("slow_tower_modifier", 0.0)
            reduce_dmg = effects.get("reduce_tower_damage", 0.0)
            if slow_tower > 0.0 or reduce_dmg > 0.0:
                for structure in battle.structures.values():
                    sq, sr = float(structure.position.q), float(structure.position.r)
                    if hex_world_distance(rq, rr, sq, sr) <= radius:
                        structure.aura_reload_modifier += slow_tower
                        structure.aura_damage_modifier += reduce_dmg

    def _step_wave(
        self,
        wave: Any,
        dt_ms: float,
        ruler_level: int = 1,
        ruler_cfg: "dict[str, Any] | None" = None,
        aura_choice: str = "",
    ) -> list[Critter]:
        """Step a wave: decrement spawn timer and spawn critters as needed.

        This function manages the spawn timing for a single wave, spawning
        critters at the configured spawn interval until all slots are filled.

        Each critter consumes a number of slots (e.g. CART costs 2 slots, SLAVE costs 1).
        The wave spawner fills the wave until num_critters_spawned >= wave.slots.

        Args:
            wave: The wave object with .iid (critter type), .slots (total slot capacity),
                  .num_critters_spawned (slots filled so far), and .next_critter_ms.
            dt_ms: Time delta in milliseconds.

        Returns:
            List of newly spawned Critter objects (may be empty).
        """
        critters: list[Critter] = []

        if self._mark_wave_complete_if_blocked(wave):
            return critters

        # Decrement spawn timer
        next_spawn_ms = max(0, wave.next_critter_ms - dt_ms)
        critters_spawned = wave.num_critters_spawned

        # Spawn critters if wave hasn't finished
        if next_spawn_ms <= 0:
            critter_slot_cost = self._get_wave_critter_slot_cost(wave)

            # Spawn if it fits, or if this is the very first critter of the wave
            if critters_spawned == 0 or critters_spawned + critter_slot_cost <= wave.slots:
                if ruler_cfg is not None:
                    critter = self._make_ruler_critter(wave.iid, ruler_level, path=[], ruler_cfg=ruler_cfg, aura_choice=aura_choice)
                else:
                    critter = self._make_critter_from_item(wave.iid, path=[])
                critters.append(critter)
                critters_spawned += critter_slot_cost
                next_spawn_ms = self._get_critter_spawn_interval(wave.iid)
            else:
                wave.num_critters_spawned = critters_spawned
                wave.next_critter_ms = int(next_spawn_ms)
                self._mark_wave_complete_if_blocked(wave)
                return critters

        # Update wave state with new pointers and timer
        wave.num_critters_spawned = critters_spawned
        wave.next_critter_ms = int(next_spawn_ms)

        return critters

    def _step_armies(self, battle: BattleState, dt_ms: float) -> None:
        """Advance wave timers, spawn critters from all active armies."""
        if not battle.critter_path:
            log.warning("[_step_armies] Battle %d has no critter path", battle.bid)
            return

        cu = self._gc.critter_upgrades if self._gc else None

        for army in battle.armies.values():
            uid = army.uid  # owner uid from the Army object (not the dict key)
            attacker_item_upgrades: dict[str, Any] | None = None
            emp = None
            from gameserver.network.handlers._core import _svc as _core_svc
            try:
                svc = _core_svc()
                emp = svc.empire_service.get(uid) if svc.empire_service else None
                attacker_item_upgrades = emp.item_upgrades if emp else None
            except AssertionError:
                pass  # services not initialized (e.g. headless simulation) — ruler_level defaults to 1

            ruler_level = emp.ruler.level if emp else 1
            aura_choice = emp.ruler.aura_choice if emp else ""

            for wave in army.waves:
                ruler_cfg: dict[str, Any] | None = self._rulers.get(wave.iid)
                new_critters = self._step_wave(
                    wave, dt_ms,
                    ruler_level=ruler_level,
                    ruler_cfg=ruler_cfg,
                    aura_choice=aura_choice,
                )
                for critter in new_critters:
                    critter.path = battle.critter_path
                    critter.owner_uid = uid
                    if cu and attacker_item_upgrades and ruler_cfg is None:
                        up = upgraded_critter_stats(
                            cu, attacker_item_upgrades.get(critter.iid, {}),
                            critter.health, critter.speed, critter.armour,
                        )
                        critter.health = critter.max_health = up.health
                        critter.speed = up.speed
                        critter.armour = up.armour
                    critter.relic_iid = wave.relic_iid
                    battle.critters[critter.cid] = critter
                    battle.critters_spawned += 1
                    self._count(battle, critter.iid, "spawned")
                    log.debug("[SPAWN] Critter cid=%d (%s) owner=%d wave=%d (%.2f/%.2f, path=%d)",
                             critter.cid, critter.iid, uid, wave.wave_id,
                             wave.num_critters_spawned, wave.slots, len(critter.path))


    # -- Finish conditions -----------------------------------------------
    def _check_finished(self, battle: BattleState) -> None:
        """Check if battle is done: all armies dispatched and no critters left."""
        if battle.is_finished:
            return
        if battle.elapsed_ms < battle.MIN_KEEP_ALIVE_MS:
            return

        if battle.defender and battle.defender.resources.get("life", 0) < 1.0:
            battle.is_finished = True
            battle.keep_alive = False
            battle.defender_won = False
            log.info("[FINISH] Battle bid=%d finished (defender lost all life)", battle.bid)
            return

        # All armies from all attackers must be exhausted
        all_armies_done = True
        for army in battle.armies.values():
            for wave in army.waves:
                if not self._mark_wave_complete_if_blocked(wave):
                    all_armies_done = False
                    break
            if not all_armies_done:
                break

        if all_armies_done and len(battle.critters) == 0:
            battle.is_finished = True
            battle.keep_alive = False
            battle.defender_won = True
            log.info("[FINISH] Battle bid=%d finished (defender won)", battle.bid)
        
        


    @staticmethod
    def _count(battle: BattleState, iid: str, key: str, amount: float = 1.0) -> None:
        """Add to the per-critter-type tally that telemetry reads at the end of a battle."""
        stats = battle.critter_stats.setdefault(iid, {})
        stats[key] = stats.get(key, 0.0) + amount

    def _critter_finished(self, battle: BattleState, critter: Critter) -> None:
        """Handle critter reaching the castle.
        
        Attacker gains the capture resources, defender loses life.
        """
        battle.removed_critters.append({"cid": critter.cid, "iid": critter.iid, "reason": "reached", "path_progress": critter.path_progress, "damage": critter.damage})
        battle.critters_reached += 1
        battle.critters_reached_slots += critter.slots
        self._count(battle, critter.iid, "reached")
        self._count(battle, critter.iid, "life_damage", critter.damage)
        if critter.relic_iid:
            battle.relic_results[critter.relic_iid] = False
        # Remove critter from battle
        del battle.critters[critter.cid]
        
        # Calculate damage to defender from critter.damage field
        life_damage = critter.damage
        
        # Apply damage to defender
        if battle.defender:
            current_life = battle.defender.resources.get("life", 0.0)
            new_life = max(0.0, current_life - life_damage)
            battle.defender.resources["life"] = new_life
            
            log.debug("[FINISHED] Critter cid=%d (%s) reached goal, defender life: %.1f -> %.1f (damage: %.1f)",
                     critter.cid, critter.iid, current_life, new_life, life_damage)
        
        # Track defender losses for summary
        battle.defender_losses["life"] = battle.defender_losses.get("life", 0.0) + life_damage

        # Flag if a ruler critter reached the castle
        # Give capture resources to the owning attacker
        owner_uid = critter.owner_uid or (battle.attacker_uids[0] if battle.attacker_uids else 0)

        if critter.is_ruler:
            battle.ruler_reached_goal = True
            battle.ruler_reached_uids.append(owner_uid)
            log.info("[battle] Ruler critter '%s' reached the castle (bid=%d, owner=%d)",
                     critter.iid, battle.bid, owner_uid)

        if owner_uid and critter.capture:
            if owner_uid not in battle.attacker_gains:
                battle.attacker_gains[owner_uid] = {}
            for resource, amount in critter.capture.items():
                if resource != "life":
                    battle.attacker_gains[owner_uid][resource] = (
                        battle.attacker_gains[owner_uid].get(resource, 0.0) + amount
                    )

    def _critter_died(self, battle: BattleState, critter: Critter) -> None:
        """Handle critter killed by tower.

        Defender gains gold equal to the critter's value.
        Spawns child critters if spawn_on_death is configured.
        """
        battle.removed_critters.append({"cid": critter.cid, "iid": critter.iid, "reason": "died", "path_progress": critter.path_progress, "value": critter.value})
        battle.critters_killed += 1
        self._count(battle, critter.iid, "killed")
        if critter.relic_iid:
            battle.relic_results[critter.relic_iid] = True
        if critter.last_hit_sid:
            battle.tower_kills[critter.last_hit_sid] = battle.tower_kills.get(critter.last_hit_sid, 0) + 1
        _s = None
        try:
            from gameserver.network.handlers._core import _svc as _core_svc
            _s = _core_svc()
            _era_idx = (_s.empire_service._item_era_index.get(critter.iid, 0) + 1) if _s.empire_service else 1
        except AssertionError:
            _era_idx = 1
        battle.kills_era_xp_sum += _era_idx
        del battle.critters[critter.cid]

        # Award gold to defender — tripled (config anti_farm_defender_gold_multiplier)
        # while this battle's attacker is under anti-farming protection (see
        # models/battle.py's farming_attacker_uids docstring).
        if battle.defender and critter.value > 0:
            gold_mult = 1.0
            if battle.farming_attacker_uids and set(battle.attacker_uids) & battle.farming_attacker_uids:
                gold_mult = getattr(_s.game_config, "anti_farm_defender_gold_multiplier", 3.0) if _s else 3.0
            awarded = critter.value * gold_mult
            gold = battle.defender.resources.get("gold", 0.0)
            battle.defender.resources["gold"] = gold + awarded
            battle.defender_gold_earned += awarded
            log.debug("[KILLED] Critter cid=%d (%s) killed — defender awarded %.1f gold (total: %.1f)",
                     critter.cid, critter.iid, awarded, battle.defender.resources["gold"])
        else:
            log.debug("[KILLED] Critter cid=%d (%s) killed at path_progress=%.2f",
                     critter.cid, critter.iid, critter.path_progress)

        if critter.spawn_on_death:
            self._spawn_death_critters(battle, critter)

    def _spawn_death_critters(self, battle: BattleState, dead: Critter) -> None:
        """Spawn child critters at the dead critter's position, spread within ~1 hex tile.

        All spawned critters are placed slightly behind the dead carrier,
        offset backwards along the path but staying within roughly one hex tile.
        """
        path_len = max(len(dead.path) - 1, 1)
        # 1 hex tile in path_progress units
        one_tile = 1.0 / path_len
        # Total spawn count across all types
        total = sum(dead.spawn_on_death.values())
        # Spread all spawns within 1.2 of a hex tile
        spread = one_tile * 1.2
        spacing = spread / max(total, 1)

        spawn_idx = 0
        for iid, count in dead.spawn_on_death.items():
            for i in range(count):
                offset = spacing * (spawn_idx + 1)
                spawn_progress = max(0.0, dead.path_progress - offset)
                child = self._make_critter_from_item(iid, path=dead.path, path_progress=spawn_progress)
                battle.critters[child.cid] = child
                self._count(battle, child.iid, "spawned")
                log.debug("[SPAWN_ON_DEATH] Critter cid=%d (%s) spawned from dead cid=%d at progress=%.3f",
                         child.cid, child.iid, dead.cid, spawn_progress)
                spawn_idx += 1


    # -- Broadcasting (delta-based, like Java) ---------------------------

    @staticmethod
    def _critter_changes(critter: Critter, sent: dict[str, Any], elapsed_ms: float) -> dict[str, Any]:
        """Fields of a critter the observers do not know yet; updates ``sent``.

        ``path_progress`` and ``speed`` are sent together, and only when the
        speed changed or the position the client computes from the last pair is
        off. Slow and burn are sent when they start and end.
        """
        changes: dict[str, Any] = {}
        health = round(critter.health, 1)
        if sent.get("health") != health:
            changes["health"] = sent["health"] = health
        for key, value in (("slow_remaining_ms", critter.slow_remaining_ms),
                           ("burn_remaining_ms", critter.burn_remaining_ms)):
            if sent.get(key) != (value > 0):
                sent[key] = value > 0
                changes[key] = max(0, int(value))
        if sent.get("in_aura") != critter.in_aura:
            changes["in_aura"] = sent["in_aura"] = critter.in_aura

        speed = round(critter.effective_speed, 3)
        path_length = max(1, len(critter.path) - 1)
        if sent.get("speed") == speed:
            travelled = speed * (elapsed_ms - sent["at_ms"]) / 1000.0
            predicted = min(1.0, sent["path_progress"] + travelled / path_length)
            if abs(predicted - critter.path_progress) * path_length <= _MAX_DRIFT_TILES:
                return changes
        changes["speed"] = sent["speed"] = speed
        changes["path_progress"] = sent["path_progress"] = round(critter.path_progress, 4)
        sent["at_ms"] = elapsed_ms
        return changes

    async def _broadcast(
        self,
        battle: BattleState,
        send_fn: Callable[[int, dict[str, Any]], Awaitable[bool]],
    ) -> None:
        """Send battle_update to all observers: only what changed since the last one.

        Positions are dead-reckoned by the client (path_progress + speed at
        ``elapsed_ms``), see ``_critter_changes``.
        """
        # Opt 1: static fields (iid, max_health, scale) only for first-seen critters
        new_critters: list[dict[str, Any]] = []
        critter_updates: list[dict[str, Any]] = []
        for cid, critter in battle.critters.items():
            sent = battle.sent_critters.get(cid)
            if sent is None:
                sent = battle.sent_critters[cid] = {}
                new_critters.append({
                    "cid": cid,
                    **self._critter_changes(critter, sent, battle.elapsed_ms),
                    "iid": critter.iid,
                    "max_health": critter.max_health,
                    "scale": critter.scale,
                    "sprite_y_offset": critter.sprite_y_offset,
                    "sprite_key": critter.sprite_key,
                    "aura_radius": critter.aura_radius,
                    "is_ruler": critter.is_ruler,
                    **({"relic_iid": critter.relic_iid} if critter.relic_iid else {}),
                    "owner_uid": critter.owner_uid,
                    "path_length": max(1, len(critter.path) - 1),
                })
            else:
                changes = self._critter_changes(critter, sent, battle.elapsed_ms)
                if changes:
                    critter_updates.append({"cid": cid, **changes})

        # Take the list before sending: the battle loop keeps running during the
        # awaits below, and a removal must never get lost.
        removed_critters, battle.removed_critters = battle.removed_critters, []
        for rc in removed_critters:
            battle.sent_critters.pop(rc["cid"], None)

        # Opt 3: every shot is sent once, with the time it still needs; the client computes the flight itself
        # (static fields come from battle_setup). 0 = it arrived before this broadcast.
        shot_updates: list[dict[str, Any]] = [
            {
                "source_sid": shot.source_sid,
                "target_cid": shot.target_cid,
                "flight_ms": max(0, round(shot.flight_remaining_ms)),
            }
            for shot in battle.new_shots
        ]
        battle.new_shots = []

        defender_life = battle.defender.resources.get("life", 0) if battle.defender else 0
        # Opt 5: defender_max_life sent once in battle_setup, not repeated here

        # Opt 2: wave_info only when the list actually changed
        upcoming_waves = self.build_upcoming_waves(battle.armies)
        wave_infos_json = str(upcoming_waves)

        debuffed_sids = [sid for sid, s in battle.structures.items()
                         if s.aura_damage_modifier > 0 or s.aura_reload_modifier > 0]
        # Towers keep their turret on the critter they are focused on, between shots too
        focus_targets = [[sid, s.focus_cid] for sid, s in battle.structures.items()
                         if s.focus_cid is not None and s.focus_cid in battle.critters]

        msg: dict[str, Any] = {
            "type": "battle_update",
            "bid": battle.bid,
            "elapsed_ms": battle.elapsed_ms,
            "new_critters": new_critters,
            "critters": critter_updates,
            "shots": shot_updates,
            "removed_critters": removed_critters,
            "defender_life": round(defender_life, 1),
        }
        for key, value in (("debuffed_sids", debuffed_sids), ("focus_targets", focus_targets)):
            if battle.sent_tower_lists.get(key) != value:
                msg[key] = battle.sent_tower_lists[key] = value

        if wave_infos_json != battle.last_wave_infos_json:
            msg["wave_info"] = upcoming_waves[0] if upcoming_waves else None
            msg["wave_infos"] = upcoming_waves
            battle.last_wave_infos_json = wave_infos_json

        # Record for replay before clearing deltas. Periodically flush to disk
        # so a very long battle never accumulates its full event history in
        # memory (see ReplayRecorder.FLUSH_INTERVAL_MS).
        if battle.recorder is not None:
            battle.recorder.record(battle.elapsed_ms, msg)
            battle.recorder.maybe_flush(battle.elapsed_ms)

        # Send to all observers (snapshot to avoid mutation during async iteration)
        for uid in list(battle.observer_uids):
            await send_fn(uid, msg)

    def _ruler_steal_bonus_per_attacker(self, battle: BattleState) -> dict[str, float]:
        """Return per-attacker ruler steal bonus (already stacked in empire.effects) as {str(uid): value}."""
        cfg_default = getattr(self._gc, "ruler_artifact_steal_bonus", 0.15) if self._gc else 0.15
        result: dict[str, float] = {}
        try:
            from gameserver.network.handlers._core import _svc as _core_svc
            _s = _core_svc()
            for uid in battle.attacker_uids:
                emp = _s.empire_service.get(uid) if _s.empire_service else None
                result[str(uid)] = emp.get_effect("ruler_artifact_steal_bonus", cfg_default) if emp is not None else cfg_default
        except Exception:
            for uid in battle.attacker_uids:
                result[str(uid)] = cfg_default
        return result

    async def send_summary(
        self,
        battle: BattleState,
        send_fn: Callable[[int, dict[str, Any]], Awaitable[bool]],
        loot: dict[str, Any] | None = None,
        ruler_xp_gained: dict[int, float] | None = None,
        pvp_gold_bonus: float = 0.0,
        ruler_xp_pvp_bonus: dict[int, float] | None = None,
        artifact_steal_chances: dict[int, float] | None = None,
        army_steal_multipliers: dict[int, float] | None = None,
        critter_gold_bonus: float = 0.0,
    ) -> None:
        """Send battle_summary when battle ends.

        Args:
            loot: Optional loot dict computed after battle ends (only on defender loss).
                  Shape: {knowledge, culture, artifact}
            ruler_xp_gained: Optional dict mapping attacker uid -> XP gained this battle.
            pvp_gold_bonus: Extra gold awarded to defender for surviving a human attacker.
            ruler_xp_pvp_bonus: uid -> bonus XP from attacking a higher-era defender.
            critter_gold_bonus: Extra gold awarded to defender via `critter_gold_modifier`.
        """
        total_waves = sum(len(a.waves) for a in battle.armies.values())
        # army_names: uid → list of army names (one uid can have multiple armies)
        army_names_by_uid: dict[int, list[str]] = {}
        for a in battle.armies.values():
            army_names_by_uid.setdefault(a.uid, []).append(a.name)
        # attacker_empire_names: uid → empire name (resolved from defender/svc if available)
        attacker_empire_names: dict[int, str] = {}
        try:
            from gameserver.network.handlers._core import _svc as _core_svc
            _s = _core_svc()
            for uid in battle.attacker_uids:
                emp = _s.empire_service.get(uid) if _s.empire_service else None
                attacker_empire_names[uid] = emp.name if emp else str(uid)
        except Exception:
            pass
        msg: dict[str, Any] = {
            "type": "battle_summary",
            "bid": battle.bid,
            "defender_won": battle.defender_won or False,
            "attacker_uid": battle.attacker_uids[0] if battle.attacker_uids else None,
            "attacker_uids": list(battle.attacker_uids),
            "army_name": battle.army.name if battle.army else "",
            "army_names": army_names_by_uid,
            "attacker_empire_names": attacker_empire_names,
            "attacker_gains": dict(battle.attacker_gains),
            "defender_losses": dict(battle.defender_losses),
            "defender_gold_earned": battle.defender_gold_earned,
            "pvp_gold_bonus": round(pvp_gold_bonus),
            "critter_gold_bonus": round(critter_gold_bonus),
            "critters_spawned": battle.critters_spawned,
            "critters_killed": battle.critters_killed,
            "critters_reached": battle.critters_reached,
            "duration_s": round(battle.elapsed_ms / 1000, 1),
            "num_waves": total_waves,
            "num_towers": len(battle.structures),
            "loot": loot or {},
            "ruler_xp": {str(uid): round(xp) for uid, xp in (ruler_xp_gained or {}).items()},
            "ruler_xp_pvp_bonus": {str(uid): round(xp) for uid, xp in (ruler_xp_pvp_bonus or {}).items() if xp > 0},
            "ruler_reached_goal": battle.ruler_reached_goal,
            "ruler_artifact_steal_bonus": self._ruler_steal_bonus_per_attacker(battle),
            "artifact_steal_chances": {str(uid): c for uid, c in (artifact_steal_chances or {}).items()},
            "army_steal_multipliers": {str(uid): m for uid, m in (army_steal_multipliers or {}).items()},
        }

        # Recompute the path from the defender's current tiles now that the battle is
        # over, so the client immediately shows the up-to-date (possibly changed) path.
        if battle.defender and getattr(battle.defender, 'hex_map', None):
            from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle

            computed_path = find_path_from_spawn_to_castle(battle.defender.hex_map)
            msg["path"] = [[c.q, c.r] for c in computed_path] if computed_path else None
        else:
            msg["path"] = None

        # Record summary for replay
        if battle.recorder is not None:
            battle.recorder.record(battle.elapsed_ms, msg)

        for uid in list(battle.observer_uids):
            await send_fn(uid, msg)

    # -- Loot (stub) -----------------------------------------------------

    def apply_battle_resources(
        self, 
        battle: BattleState, 
        attacker_empires: dict[int, "Empire"],
        defender_empire: "Empire",
    ) -> None:
        """Apply resource transfers after battle ends.
        
        Args:
            battle: Completed battle state with captured resources.
            attacker_empires: Dict of attacker UID -> Empire object.
            defender_empire: The defending Empire object.
        """
        
        # Transfer losses from defender
        for resource_key, amount in battle.defender_losses.items():
            if resource_key in defender_empire.resources:
                if resource_key == "life":
                    amount = min(amount, defender_empire.max_life)
                defender_empire.resources[resource_key] = max(0,
                    defender_empire.resources[resource_key] - amount)
                log.debug("Defender lost %.0f %s", amount, resource_key)
        
        # Transfer gains to attackers
        for attacker_uid, gains in battle.attacker_gains.items():
            attacker = attacker_empires.get(attacker_uid)
            if attacker:
                for resource_key, amount in gains.items():
                    if resource_key not in attacker.resources:
                        attacker.resources[resource_key] = 0.0
                    attacker.resources[resource_key] += amount
                    log.debug("Attacker %d gained %.0f %s", attacker_uid, amount, resource_key)

    def loot_defender(
        self, battle: BattleState, defender: Empire, attackers: dict[int, Empire]
    ) -> None:
        """Apply end-of-battle loot on defender loss."""
        # TODO: implement full loot like Java
        pass
