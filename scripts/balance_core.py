"""balance_core.py — Reference mazes, boost profiles and battle cells for balancing.

Shared by `scripts/sim_random_maze.py` and `scripts/balance_check.py`. A *cell* is
one combination of era, maze reference, boost profile, heat and army; it is
simulated over `n` seeded trials. The same seed gives the same maze and army, so
two config variants are compared on identical inputs.
"""

from __future__ import annotations

import inspect
import logging
import math
import random
import subprocess
import sys
import types
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "python_server" / "src"))
sys.path.insert(0, str(REPO_ROOT))

import yaml

from gameserver.engine.ai_heat import modifiers_for_heat
from gameserver.engine.battle_service import BattleService
from gameserver.engine.building_boost import _neighbor_names
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.hex_pathfinding import hex_world_distance
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.main import load_configuration
from gameserver.models.army import Army
from gameserver.models.items import ItemType
from gameserver.models.structure import structure_from_item
from gameserver.util import army_generator
from gameserver.util.effects import TOWER_BOOST_EFFECT
from gameserver.util.eras import ERA_ORDER
from gameserver.util.events import EventBus

from scripts.army_pool import CRITTERS_PATH, generate_random_army
from scripts.battle_sim import build_structures, make_battle, run_battle
from scripts.maze_pool import generate_random_maze

CONFIG_DIR = REPO_ROOT / "python_server" / "config"
TARGETS_PATH = REPO_ROOT / "scripts" / "balance_targets.yaml"
QUANTILES = ("p25", "p50", "p75")
BOOST_PROFILES = ("none", "typical", "max")
# At most this many boosting buildings fit around one tower next to the path.
MAX_STACK = 2


def load_targets() -> dict[str, Any]:
    return yaml.safe_load(TARGETS_PATH.read_text())


@dataclass
class Context:
    cfg: Any
    items: dict[str, Any]
    upgrades: UpgradeProvider
    empire_service: EmpireService
    battle_service: BattleService


@lru_cache(maxsize=1)
def context() -> Context:
    """Game config and services, loaded once per process."""
    logging.disable(logging.CRITICAL)
    cfg = load_configuration(config_dir=str(CONFIG_DIR))
    items = {item.iid: item for item in cfg.items}
    upgrades = UpgradeProvider()
    upgrades.load(cfg.items)
    empire_service = EmpireService(upgrades, EventBus(), game_config=cfg.game,
                                   item_era_index=cfg.item_era_index)
    return Context(cfg, items, upgrades, empire_service, BattleService(items=items, gc=cfg.game))


@lru_cache(maxsize=1)
def _git_army_generator(commit: str) -> types.ModuleType:
    """`army_generator` as it was in `commit` (K0 replays the armies of the main game)."""
    source = subprocess.run(
        ["git", "show", f"{commit}:python_server/src/gameserver/util/army_generator.py"],
        cwd=REPO_ROOT, check=True, capture_output=True, text=True,
    ).stdout
    module = types.ModuleType(f"army_generator_{commit}")
    exec(compile(source, module.__name__, "exec"), module.__dict__)  # noqa: S102 - own repo history
    return module


@lru_cache(maxsize=4)
def _git_game_yaml(commit: str) -> dict[str, Any]:
    """`game.yaml` as it was in `commit`."""
    source = subprocess.run(
        ["git", "show", f"{commit}:python_server/config/game.yaml"],
        cwd=REPO_ROOT, check=True, capture_output=True, text=True,
    ).stdout
    return yaml.safe_load(source)


def _git_ai_generator(commit: str) -> dict[str, Any]:
    """The `ai_generator` army sizes of `commit`."""
    return _git_game_yaml(commit)["ai_generator"]


def build_army(era: str, seed: int, heat: int, aid: int, *, generator_commit: str | None = None,
               critter_type: str | None = None, slot_scale: float | None = None) -> Army:
    ctx = context()
    gc = ctx.cfg.game
    if generator_commit is None:
        modifiers = modifiers_for_heat(heat, gc)
        if slot_scale is not None:
            modifiers["slot_scale"] = slot_scale
        return generate_random_army(era, gc.ai_generator, seed=seed, aid=aid, critter_type=critter_type,
                                    **modifiers).army
    old = _git_army_generator(generator_commit)
    bosses = army_generator.parse_boss_iids(CRITTERS_PATH)
    extra: dict[str, Any] = {}
    if "slot_scale" in inspect.signature(old.generate_army).parameters:
        # The commit already had an AI heat: it scales the slots by 1 + slot_factor * heat
        heat_cfg = _git_game_yaml(generator_commit).get("ai_heat") or {}
        extra["slot_scale"] = 1.0 + heat_cfg.get("slot_factor", 0.0) * heat
    result = old.generate_army(era, _git_ai_generator(generator_commit), army_generator.parse_critter_era_groups(CRITTERS_PATH),
                               army_generator.parse_slot_by_iid(CRITTERS_PATH), seed=seed, boss_iids=bosses, **extra)
    waves = army_generator.build_critter_waves(result["waves"], 15000.0, boss_iids=bosses)
    return Army(aid=aid, uid=0, name=result["name"], waves=waves)


def tower_boosters(era: str) -> list[tuple[float, int]]:
    """``(boost value, boosted tiles)`` of every tower booster an empire can have in `era`.

    Chains count once: a successor replaces its predecessors and inherits their effects.
    """
    ctx = context()
    available = {
        it.iid: 0.0 for it in ctx.items.values()
        if it.item_type == ItemType.BUILDING and it.era in ERA_ORDER
        and ERA_ORDER.index(it.era) <= ERA_ORDER.index(era)
    }
    replaced = ctx.upgrades.superseded_buildings(available)
    boosters = []
    for iid in available:
        value = ctx.upgrades.get_effects(iid).get(TOWER_BOOST_EFFECT, 0.0)
        tiles = len(_neighbor_names(ctx.upgrades, iid))
        if iid not in replaced and value > 0 and tiles:
            boosters.append((value, tiles))
    return sorted(boosters, reverse=True)


def _coverage(structure: Any, path: list) -> float:
    """Path length (in tiles) within range of a tower."""
    samples = 4
    hits = 0
    for a, b in zip(path, path[1:]):
        for k in range(samples):
            t = k / samples
            q, r = a.q + (b.q - a.q) * t, a.r + (b.r - a.r) * t
            if hex_world_distance(structure.position.q, structure.position.r, q, r) <= structure.range:
                hits += 1
    return hits / samples


def boost_cells(profile: str, era: str, structures: dict, path: list) -> dict[tuple[int, int], float]:
    """Tower boost per tile, put on the towers that cover the most path.

    ``typical``: each booster reaches half of its tiles with a tower, no stacking.
    ``max``: every boosted tile holds a tower, up to `MAX_STACK` boosts per tower.
    """
    if profile == "none":
        return {}
    ranked = sorted(structures.values(), key=lambda s: -_coverage(s, path))
    count: dict[tuple[int, int], int] = {}
    cells: dict[tuple[int, int], float] = {}
    stack = 1 if profile == "typical" else MAX_STACK
    for value, tiles in tower_boosters(era):
        reach = math.ceil(tiles / 2) if profile == "typical" else tiles
        for s in ranked:
            if reach == 0:
                break
            key = (s.position.q, s.position.r)
            if count.get(key, 0) < stack:
                count[key] = count.get(key, 0) + 1
                cells[key] = cells.get(key, 0.0) + value
                reach -= 1
    return cells


@dataclass(frozen=True)
class Cell:
    era: str
    quantile: str = "p50"
    scale: float = 1.0
    boost: str = "none"
    heat: int = 0
    armies: int = 1
    army_era: str | None = None
    generator_commit: str | None = None
    tower_type: str | None = None
    critter_type: str | None = None
    slot_scale: float | None = None  # overrides the heat factor on wave slots


@dataclass
class Trial:
    won: bool
    life_pct: float
    gold: float


def apply_tower_mix(structures: dict, mix: Mapping[str, int], seed: int, tower_type: str | None) -> dict:
    """Replace the generated towers by draws from the real tower mix of the era."""
    ctx = context()
    pool = {k: n for k, n in mix.items()
            if tower_type is None or ctx.items[k.split(":")[0]].tower_type == tower_type}
    if not pool:
        return structures
    picks = random.Random(seed).choices(list(pool), weights=list(pool.values()), k=len(structures))
    out = {}
    for (sid, old), pick in zip(structures.items(), picks):
        iid, select = pick.split(":")
        out[sid] = structure_from_item(sid=sid, iid=iid, position=old.position, item=ctx.items[iid],
                                       select_override=select)
    return out


def reference_maze(cell: Cell, seed: int, reference: Mapping[str, Any], calibration: float = 1.0) -> Any:
    ctx = context()
    ref = reference[cell.era]
    i = QUANTILES.index(cell.quantile)
    scale = cell.scale * calibration
    # The generator counts corridor tiles, the reference counts path steps.
    length = max(2, round(ref["path"][i] * scale) + 1)
    towers = max(1, round(ref["towers"][i] * scale))
    return generate_random_maze(cell.era, ctx.empire_service, ctx.items, ctx.cfg.game, seed=seed, top_n=2,
                                life=float(ref["life"][i]), tower_type=cell.tower_type,
                                target_length=length, target_towers=towers)


def reference_structures(cell: Cell, seed: int, maze: Any, mix: Mapping[str, Mapping[str, int]]) -> dict:
    structures = build_structures(maze.hex_map, context().items)
    return apply_tower_mix(structures, mix.get(cell.era) or {}, seed, cell.tower_type)


def run_trial(cell: Cell, seed: int, targets: Mapping[str, Any], dt_ms: float = 15.0) -> Trial:
    ctx = context()
    reference = targets["reference"]
    maze = reference_maze(cell, seed, reference, (targets.get("calibration") or {}).get(cell.era, 1.0))
    structures = reference_structures(cell, seed, maze, targets.get("tower_mix") or {})
    armies = [
        build_army(cell.army_era or cell.era, seed + 1_000_000 * k + 500_000, cell.heat, k + 1,
                   generator_commit=cell.generator_commit, critter_type=cell.critter_type,
                   slot_scale=cell.slot_scale)
        for k in range(cell.armies)
    ]
    levels = reference[cell.era].get("upgrades") or {}
    battle = make_battle(
        armies[0], structures, maze.path, defender_life=maze.life,
        item_upgrades={s.iid: dict(levels) for s in structures.values()} if levels else None,
        boost_cells=boost_cells(cell.boost, cell.era, structures, maze.path),
        extra_armies=armies[1:],
    )
    result = run_battle(ctx.battle_service, battle, dt_ms=dt_ms)
    life_pct = 100 * result.life_left / result.max_life if result.max_life else 0.0
    return Trial(result.defender_won, life_pct, battle.defender_gold_earned)
