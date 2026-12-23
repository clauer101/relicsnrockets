"""Shared army generation logic used by both ai_service and the FastAPI web server.

Generates era-appropriate random AI armies using game.yaml ai_generator config
and critters.yaml era groupings.
"""

from __future__ import annotations

import math
import random
from pathlib import Path
from typing import Any, TYPE_CHECKING

if TYPE_CHECKING:
    from gameserver.models.army import CritterWave

BARBARIAN_NAMES: list[str] = [
    "Rude Barbarians", "Lazy Raiders", "Angry Mob", "Wandering Pillagers",
    "Grumpy Marauders", "Desperate Looters", "Hungry Invaders", "Rowdy Plunderers",
    "Clumsy Attackers", "Ragged Warband", "Restless Horde", "Drunken Raiders",
    "Bored Mercenaries", "Petty Bandits", "Disorganized Mob", "Frenzied Pillagers",
    "Crude Invaders", "Savage Rabble", "Muddy Marauders", "Stubborn Raiders",
    "Shrieking Horde", "Reckless Looters", "Forgotten Warband", "Blundering Invaders",
    "Howling Savages", "Rampaging Rabble", "Weary Plunderers", "Unlucky Raiders",
    "Noisy Barbarians", "Relentless Mob",
]

# ── Era definitions ───────────────────────────────────────────────────────────

# Era order — lowercase English, canonical format (matches ERA_ORDER in eras.py)
ERA_ORDER_INTERNAL: list[str] = [
    "stone", "neolithic", "bronze", "iron",
    "medieval", "renaissance", "industrial", "modern", "future",
]

# Alias kept for backward compatibility; identical to ERA_ORDER_INTERNAL
ERA_BACKEND_TO_INTERNAL: dict[str, str] = {k: k for k in ERA_ORDER_INTERNAL}

# ── Critter YAML parsing ──────────────────────────────────────────────────────

def parse_critter_era_groups(critters_yaml: Path) -> dict[str, list[str]]:
    """Return {era_key: [iid, ...]} from critters.yaml era: fields."""
    import yaml as _yaml
    result: dict[str, list[str]] = {k: [] for k in ERA_ORDER_INTERNAL}
    try:
        data = _yaml.safe_load(critters_yaml.read_text(encoding="utf-8")) or {}
    except OSError:
        return result
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        era = item.get("era", ERA_ORDER_INTERNAL[0])
        if era in result:
            result[era].append(iid)
    return result


def parse_slot_by_iid(critters_yaml: Path) -> dict[str, float]:
    """Return {iid: slot_cost} from critters.yaml."""
    import yaml
    data = yaml.safe_load(critters_yaml.read_text(encoding="utf-8")) or {}
    return {iid: max(0.1, float(v.get("slots", 1))) for iid, v in data.items() if isinstance(v, dict)}


def parse_boss_iids(critters_yaml: Path) -> set[str]:
    """Return the iids of all boss critters from critters.yaml."""
    import yaml
    data = yaml.safe_load(critters_yaml.read_text(encoding="utf-8")) or {}
    return {iid for iid, v in data.items() if isinstance(v, dict) and v.get("is_boss")}


def parse_critter_type_by_iid(critters_yaml: Path) -> dict[str, str]:
    """Return {iid: critter_type} from critters.yaml (e.g. "tank", "fast").

    Used to restrict army generation to a single critter class for balancing
    experiments (`scripts/army_pool.py::generate_random_army`'s `critter_type`
    param) — not read by the live AI-attack path.
    """
    import yaml
    data = yaml.safe_load(critters_yaml.read_text(encoding="utf-8")) or {}
    return {iid: v["critter_type"] for iid, v in data.items()
            if isinstance(v, dict) and v.get("critter_type")}


# How far a wave may drift from its era order: ranks are previous=0, main=1,
# next=2 and each gets a random offset of up to this much before sorting.
ERA_ORDER_JITTER: float = 0.7

# Config keys of the four randomized army properties, per era in game.yaml:
# ``<prefix>_mean`` and ``<prefix>_var`` (variance, not standard deviation).
_DIST_DEFAULTS: dict[str, tuple[float, float]] = {
    # prefix: (default min, default max) — only used for legacy min/max configs
    "waves": (2, 4),
    "slots": (10, 20),
    "previous_era": (0, 0),
    "next_era": (0, 0),
}


def _distribution(cfg: dict[str, Any], prefix: str) -> tuple[float, float]:
    """Return ``(mean, variance)`` of one army property from an era config.

    Reads ``<prefix>_mean`` / ``<prefix>_var``. A legacy config with
    ``min_<prefix>`` / ``max_<prefix>`` is still understood: it is treated as a
    uniform distribution over that range (integer-valued for the counts).
    """
    if f"{prefix}_mean" in cfg or f"{prefix}_var" in cfg:
        return float(cfg.get(f"{prefix}_mean", 0.0)), max(0.0, float(cfg.get(f"{prefix}_var", 0.0)))
    lo_default, hi_default = _DIST_DEFAULTS[prefix]
    lo = float(cfg.get(f"min_{prefix}", lo_default))
    hi = max(lo, float(cfg.get(f"max_{prefix}", hi_default)))
    span = hi - lo + (0.0 if prefix == "slots" else 1.0)
    variance = (span * span - (0.0 if prefix == "slots" else 1.0)) / 12.0
    return (lo + hi) / 2.0, variance


# ── Army generation ───────────────────────────────────────────────────────────

def generate_army(
    era_internal: str,
    ai_generator_cfg: dict[str, Any],
    critter_era_groups: dict[str, list[str]],
    slot_by_iid: dict[str, float],
    seed: int | None = None,
    name: str | None = None,
    boss_iids: set[str] | None = None,
    slot_scale: float = 1.0,
    waves_scale: float = 1.0,
    next_era_offset: float = 0.0,
    previous_era_offset: float = 0.0,
) -> dict[str, Any]:
    """Generate a random army for the given internal era key.

    Wave count, slot capacity per wave and the number of previous-/next-era
    waves are each drawn from a normal distribution given by mean and variance
    in the era config (``waves_mean``/``waves_var``, ``slots_mean``/``slots_var``,
    ``previous_era_mean``/``previous_era_var``, ``next_era_mean``/``next_era_var``).
    Waves get bigger and more dangerous towards the end: the drawn slot
    capacities are sorted ascending, critters of later eras tend to come last,
    and a boss always closes the army.

    Args:
        era_internal: Internal era key, e.g. "renaissance".
        ai_generator_cfg: The ai_generator section from game.yaml (dict of era → params).
        critter_era_groups: {internal_era_key: [iid, ...]} from critters.yaml.
        slot_by_iid: {iid: slot_cost} lookup.
        seed: Optional RNG seed. Uses random.randint if None.
        name: Optional army name override.
        boss_iids: Boss critter iids; at most one boss critter per army.
        slot_scale: Factor on the slot capacity of every non-boss wave.
        waves_scale: Factor on the drawn wave count.
        next_era_offset: Added to the mean number of next-era waves.
        previous_era_offset: Added to the mean number of previous-era waves.

    The last four arguments carry the AI heat, see ``ai_heat.modifiers_for_heat``.

    Returns:
        dict with keys: name, waves (list of {critter, slots}), era_internal, seed.
    """
    if seed is None:
        seed = random.randint(0, 99999)

    cfg = ai_generator_cfg.get(era_internal, {})
    waves_mean, waves_var = _distribution(cfg, "waves")
    slots_mean, slots_var = _distribution(cfg, "slots")
    prev_mean, prev_var = _distribution(cfg, "previous_era")
    next_mean, next_var = _distribution(cfg, "next_era")

    era_idx = ERA_ORDER_INTERNAL.index(era_internal) if era_internal in ERA_ORDER_INTERNAL else -1
    if era_idx < 0:
        raise ValueError(f"Unknown era: {era_internal!r}")

    main_pool = critter_era_groups.get(era_internal, [])
    if not main_pool:
        raise ValueError(f"No critters defined for era: {era_internal!r}")
    prev_pool = critter_era_groups.get(ERA_ORDER_INTERNAL[era_idx - 1], []) if era_idx > 0 else []
    next_pool = critter_era_groups.get(ERA_ORDER_INTERNAL[era_idx + 1], []) if era_idx < len(ERA_ORDER_INTERNAL) - 1 else []

    rng = _mulberry32(seed)

    def normal(mean: float, var: float) -> float:
        """Normally distributed value (Box-Muller) from the seeded generator."""
        if var <= 0:
            return mean
        u1 = max(rng(), 1e-12)
        return mean + math.sqrt(var) * math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * rng())

    def draw_count(mean: float, var: float, lowest: int = 0) -> int:
        """Whole-number draw from the distribution, never below *lowest*."""
        return max(lowest, int(math.floor(normal(mean, var) + 0.5)))

    bosses = boss_iids or set()
    boss_used = False

    def pick_critter(pool: list[str]) -> str:
        nonlocal boss_used
        pick_pool = pool
        if boss_used:
            # At most one boss critter per army — re-pick from non-boss critters
            pick_pool = [i for i in pool if i not in bosses] \
                or [i for i in main_pool if i not in bosses] or pool
        iid = pick_pool[int(rng() * len(pick_pool))]
        if iid in bosses:
            boss_used = True
        return iid

    num_waves = max(1, int(math.floor(normal(waves_mean, waves_var) * waves_scale + 0.5)))
    num_prev  = min(draw_count(prev_mean + previous_era_offset, prev_var), num_waves)
    num_next  = min(draw_count(next_mean + next_era_offset, next_var), num_waves - num_prev)
    num_main  = num_waves - num_prev - num_next

    # (era rank, iid): previous = 0, main = 1, next = 2
    picks: list[tuple[int, str]] = []
    for rank, count, pool in (
        (1, num_main, main_pool),
        (0, num_prev, prev_pool or main_pool),
        (2, num_next, next_pool or main_pool),
    ):
        for _ in range(count):
            picks.append((rank, pick_critter(pool)))

    ordered = sorted(
        ((iid in bosses, rank + (rng() * 2 - 1) * ERA_ORDER_JITTER, iid) for rank, iid in picks),
        key=lambda entry: entry[:2],
    )

    # One slot capacity per non-boss wave, drawn from the era distribution and
    # sorted ascending so that waves still grow towards the end of the army.
    non_boss_count = sum(1 for is_boss, _, _ in ordered if not is_boss)
    slot_draws = sorted(normal(slots_mean, slots_var) for _ in range(non_boss_count))

    waves: list[dict[str, Any]] = []
    previous_slots = 0.0
    draw_idx = 0
    for is_boss, _, iid in ordered:
        slot_unit = slot_by_iid.get(iid, 1)
        if is_boss:
            waves.append({"critter": iid, "slots": slot_unit})  # exactly one boss spawns
            continue
        raw_s = max(slot_draws[draw_idx], 1.0) * slot_scale
        draw_idx += 1
        slots = max(slot_unit, round(raw_s / slot_unit) * slot_unit)
        # Rounding to the critter's slot cost must not shrink a later wave
        if slots < previous_slots:
            slots = math.ceil(previous_slots / slot_unit) * slot_unit
        previous_slots = slots
        waves.append({"critter": iid, "slots": slots})

    if name is None:
        name = BARBARIAN_NAMES[int(rng() * len(BARBARIAN_NAMES)) % len(BARBARIAN_NAMES)]

    return {"name": name, "waves": waves, "era_internal": era_internal, "seed": seed}


# ── CritterWave construction ──────────────────────────────────────────────────

def build_critter_waves(
    waves: list[dict[str, Any]],
    initial_wave_delay_ms: float = 15000.0,
    critter_override: str | None = None,
    boss_iids: set[str] | None = None,
) -> list["CritterWave"]:
    """Convert wave dicts (as returned by `generate_army()`, or any
    `[{"critter": iid, "slots": n}, ...]` list — also used for
    `ai_waves.yaml`-sourced hardcoded armies) into `CritterWave` objects.

    The one shared implementation for what used to be three independent
    copies of this loop (`ai_service.py`'s live AI-attack path,
    `scripts/sim_map.py`, `scripts/army_pool.py`).

    Args:
        waves: Wave specs with "critter" and "slots" keys.
        initial_wave_delay_ms: Stagger between each wave's first spawn.
        critter_override: If set, every non-boss wave's critter is replaced
            by this iid (wave `slots` capacity is left as-is — the actual
            spawn count is recomputed downstream from the override critter's
            own slot cost). Boss waves are never overridden: their `slots` is
            a sentinel sized for the boss's own slot cost so exactly one boss
            spawns, and overriding the critter there while keeping that
            sentinel would spawn hundreds of the override critter instead.
        boss_iids: Boss critter iids, used only to protect them from
            `critter_override` above.
    """
    from gameserver.models.army import CritterWave

    bosses = boss_iids or set()
    result: list[CritterWave] = []
    for i, w in enumerate(waves):
        iid = str(w.get("critter") or "").upper()
        if critter_override and iid not in bosses:
            iid = critter_override.upper()
        result.append(CritterWave(
            wave_id=i + 1,
            iid=iid,
            slots=float(w.get("slots", 1)),
            num_critters_spawned=0,
            next_critter_ms=i * initial_wave_delay_ms,
        ))
    return result


# ── Seeded RNG (matches JS Mulberry32 in ai_generator.html) ──────────────────

def _mulberry32(seed: int) -> Any:
    s = [int(seed) & 0xFFFFFFFF or 1]

    def u32(x: int) -> int:
        return int(x) & 0xFFFFFFFF

    def rng() -> float:
        s[0] += 0x6D2B79F5
        sv = u32(s[0])
        t = u32(u32(sv ^ (sv >> 15)) * u32(1 | sv))
        t = u32(t ^ u32(t + u32(u32(t ^ (t >> 7)) * u32(61 | t))))
        return u32(t ^ (t >> 14)) / 4294967296

    return rng
