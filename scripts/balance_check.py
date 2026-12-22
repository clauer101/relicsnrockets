#!/usr/bin/env python3
"""balance_check.py — Evaluate the balance acceptance criteria K0-K6.

Targets and reference data: `scripts/balance_targets.yaml`; meaning of the
criteria: `docs/BALANCING.md`. Writes `report.md` and `results.json` to
`data/balancing/<timestamp>_check/`.

Usage:
    python3 scripts/balance_check.py                       # acceptance run (n=40 x 2 seeds)
    python3 scripts/balance_check.py --quick               # n=20 x 1 seed, without the matrix
    python3 scripts/balance_check.py --quick --eras bronze iron
    python3 scripts/balance_check.py --criteria K0         # check the simulation calibration
    python3 scripts/balance_check.py --calibrate           # suggest `calibration` factors
    python3 scripts/balance_check.py --solve               # army size needed per era (K1-K3)
"""

from __future__ import annotations

import argparse
import json
import multiprocessing
import os
import statistics
import sys
import time
from dataclasses import asdict, replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts.balance_core import (
    ERA_ORDER,
    REPO_ROOT,
    Cell,
    Trial,
    context,
    load_targets,
    run_trial,
)

CRITERIA = ("K0", "K1", "K2", "K3", "K4", "K5", "K6")
QUICK_CRITERIA = ("K0", "K1", "K2", "K3", "K4", "K6")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--eras", nargs="+", default=list(ERA_ORDER), choices=ERA_ORDER)
    p.add_argument("--criteria", nargs="+", default=None, choices=CRITERIA)
    p.add_argument("--quick", action="store_true", help="n=20, one seed, no counter matrix.")
    p.add_argument("--n", type=int, default=None, help="Trials per cell and seed.")
    p.add_argument("--seeds", type=int, default=None, help="Number of master seeds.")
    p.add_argument("--matrix-n", type=int, default=8, help="Trials per matrix pairing (K5).")
    p.add_argument("--dt", type=float, default=15.0, help="Battle tick in ms (live: 15).")
    p.add_argument("--workers", type=int, default=os.cpu_count() or 1)
    p.add_argument("--calibrate", action="store_true",
                   help="Search per era the maze size factor that reproduces the live win rate (K0).")
    p.add_argument("--solve", action="store_true",
                   help="Search per era the factor on wave slots at which K1 typical, K2 and K3 are met.")
    return p.parse_args()


def tower_and_critter_types(era: str) -> tuple[list[str], list[str]]:
    items = context().items.values()
    idx = ERA_ORDER.index(era)
    towers = sorted({i.tower_type for i in items
                     if i.item_type.value == "structure" and i.tower_type
                     and i.era in ERA_ORDER and ERA_ORDER.index(i.era) <= idx})
    critters = sorted({i.critter_type for i in items
                       if i.item_type.value == "critter" and i.critter_type and i.era == era})
    return towers, critters


def plan_cells(eras: list[str], criteria: tuple[str, ...], targets: dict) -> dict[str, dict[str, Cell]]:
    """{era: {cell name: Cell}} for the requested criteria."""
    scale = targets["targets"]["maze_scale"]
    heat = context().cfg.game.ai_heat
    plan: dict[str, dict[str, Cell]] = {}
    for era in eras:
        cells: dict[str, Cell] = {}
        typical = Cell(era, "p50", scale["typical"], "typical")
        if "K0" in criteria:
            cells["live"] = Cell(era, generator_commit=targets["live_main"]["army_generator_commit"])
        if {"K1", "K4", "K6"} & set(criteria):
            cells["typical"] = typical
        if "K1" in criteria:
            cells["weak"] = Cell(era, "p25", scale["weak"], "typical")
            cells["strong"] = Cell(era, "p75", scale["strong"], "typical")
        if "K2" in criteria:
            cells["floor"] = Cell(era, "p25", scale["weak"], "none", heat=int(heat["min"]))
        if "K3" in criteria:
            cells["ceiling"] = Cell(era, "p75", scale["strong"], "max", heat=int(heat["max"]))
        if "K4" in criteria and era != ERA_ORDER[-1]:
            cells["next_army"] = Cell(era, "p50", scale["typical"], "typical",
                                      army_era=ERA_ORDER[ERA_ORDER.index(era) + 1])
        plan[era] = cells
    return plan


def plan_matrix(eras: list[str], targets: dict) -> dict[str, dict[str, Cell]]:
    scale = targets["targets"]["maze_scale"]["typical"]
    plan: dict[str, dict[str, Cell]] = {}
    for era in eras:
        towers, critters = tower_and_critter_types(era)
        plan[era] = {
            f"{t}|{c}": Cell(era, "p50", scale, "typical", tower_type=t, critter_type=c)
            for t in towers for c in critters
        }
    return plan


_TARGETS: dict = {}
_DT = 15.0


def _init_worker(targets: dict, dt: float) -> None:
    _TARGETS.update(targets)
    global _DT
    _DT = dt
    context()


def _run(task: tuple[Cell, int]) -> tuple[Cell, Trial]:
    cell, seed = task
    return cell, run_trial(cell, seed, _TARGETS, dt_ms=_DT)


def simulate(tasks: list[tuple[Cell, int]], targets: dict, workers: int, dt: float) -> dict[Cell, list[Trial]]:
    results: dict[Cell, list[Trial]] = {}
    start = time.time()
    with multiprocessing.Pool(workers, initializer=_init_worker, initargs=(targets, dt)) as pool:
        for done, (cell, trial) in enumerate(pool.imap_unordered(_run, tasks, chunksize=2), 1):
            results.setdefault(cell, []).append(trial)
            if done % 200 == 0 or done == len(tasks):
                print(f"  {done}/{len(tasks)} battles, {time.time() - start:.0f}s", file=sys.stderr, flush=True)
    return results


def win_pct(trials: list[Trial]) -> float:
    return 100 * sum(t.won for t in trials) / len(trials)


def calibrate(eras: list[str], targets: dict, args: argparse.Namespace) -> dict[str, float]:
    """Bisect per era the factor on path and tower count at which K0 matches.

    Uses other seeds than the K0 check, so that check stays independent of them.
    """
    live = targets["live_main"]
    found = {}
    for era in eras:
        cell = Cell(era, generator_commit=live["army_generator_commit"])

        def measure(factor: float) -> float:
            trial_targets = {**targets, "calibration": {era: factor}}
            tasks = [(cell, 900_000 + i) for i in range(args.n)]
            return win_pct(simulate(tasks, trial_targets, args.workers, args.dt)[cell])

        lo, hi, factor = 0.6, 1.8, 1.0
        best: tuple[float, float] = (999.0, 1.0)
        for _ in range(6):
            win = measure(factor)
            best = min(best, (abs(win - live["win"][era]), factor))
            print(f"  {era}: factor {factor:.2f} -> {win:.0f}% (live {live['win'][era]}%)", flush=True)
            if best[0] <= 5:
                break
            lo, hi = (factor, hi) if win < live["win"][era] else (lo, factor)
            factor = round((lo + hi) / 2, 2)
        found[era] = best[1]
    return found


def solve(eras: list[str], targets: dict, args: argparse.Namespace) -> None:
    """Bisect (log scale) the factor on wave slots that gives a target win rate.

    `typical` is the factor to apply to `ai_generator` min/max slots; `floor` and
    `ceiling` divided by it are what the heat range has to reach.
    """
    cells = plan_cells(eras, ("K1", "K2", "K3"), targets)
    goals = {"typical": 62.0, "floor": 70.0, "ceiling": 48.0}
    for era in eras:
        found = {}
        for name, goal in goals.items():
            lo, hi, factor = 0.15, 8.0, 1.0
            best = (999.0, 1.0, 0.0)
            for _ in range(7):
                cell = replace(cells[era][name], heat=0, slot_scale=round(factor, 2))
                tasks = [(cell, 800_000 + i) for i in range(args.n)]
                win = win_pct(simulate(tasks, targets, args.workers, args.dt)[cell])
                best = min(best, (abs(win - goal), round(factor, 2), win))
                if best[0] <= 6:
                    break
                lo, hi = (factor, hi) if win > goal else (lo, factor)
                factor = (lo * hi) ** 0.5
            found[name] = f"{best[1]:.2f} ({best[2]:.0f}%)"
        print(f"{era}: {found}", flush=True)


def evaluate(eras, criteria, targets, plan, matrix, results) -> list[dict]:
    """One row per (criterion, era): value, target, ok."""
    t = targets["targets"]
    live = targets["live_main"]
    bias = targets.get("sim_bias") or {}
    rows: list[dict] = []

    def add(criterion, era, name, value, lo=None, hi=None, info=False):
        ok = (lo is None or value >= lo) and (hi is None or value <= hi)
        target = (f"{lo:.0f}-{hi:.0f}" if lo is not None and hi is not None
                  else f">={lo:.0f}" if lo is not None else f"<={hi:.0f}")
        rows.append({"criterion": criterion, "era": era, "name": name, "value": round(value, 1),
                     "target": target, "ok": ok, "info": info})

    def win(era, name):
        return win_pct(results[plan[era][name]])

    def shifted(era, value):
        return min(100.0, max(0.0, value + bias.get(era, 0.0)))

    previous: tuple[str, float] | None = None
    for era in eras:
        if "K0" in criteria:
            tol, ref = live["tolerance"], live["win"][era]
            add("K0", era, "sim vs main live", win(era, "live"), ref - tol, ref + tol)
        if "K1" in criteria:
            lo, hi = t["typical_win"]
            add("K1", era, "typical", win(era, "typical"), shifted(era, lo), shifted(era, hi))
            add("K1", era, "weak maze", win(era, "weak"), hi=shifted(era, t["weak_max_win"]))
            add("K1", era, "strong maze", win(era, "strong"), lo=shifted(era, t["strong_min_win"]))
        if "K2" in criteria:
            add("K2", era, "heat floor", win(era, "floor"), lo=shifted(era, t["heat_floor_min_win"]))
        if "K3" in criteria:
            add("K3", era, "heat ceiling", win(era, "ceiling"), hi=shifted(era, t["heat_ceiling_max_win"]))
        if "K4" in criteria:
            if "next_army" in plan[era]:
                lo, hi = t["next_era_army_win"]
                add("K4", era, "vs next-era army", win(era, "next_army"), lo, hi)
            current = win(era, "typical")
            if previous and ERA_ORDER.index(era) == ERA_ORDER.index(previous[0]) + 1:
                add("K4", era, f"step from {previous[0]}", abs(current - previous[1]), hi=t["max_era_step"])
            previous = (era, current)
        if "K5" in criteria:
            table = {key: win_pct(results[cell]) for key, cell in matrix[era].items()}
            lo, hi = t["matrix_win"]
            skip = (set(t.get("matrix_ignore_towers", [])), set(t.get("matrix_ignore_critters", [])))
            for pos, label in ((0, "tower"), (1, "critter")):
                for kind in sorted({k.split("|")[pos] for k in table}):
                    values = [v for k, v in table.items()
                              if k.split("|")[pos] == kind and k.split("|")[1 - pos] not in skip[1 - pos]]
                    if values:
                        add("K5", era, f"{label} {kind}", statistics.mean(values), lo, hi,
                            info=kind in skip[pos])
        if "K6" in criteria:
            won = [r.gold for r in results[plan[era]["typical"]] if r.won]
            if won:
                price = context().empire_service._tile_price(targets["v2_tiles"][era])
                add("K6", era, "kill gold per win / tile price (%)", 100 * statistics.mean(won) / price,
                    hi=100, info=True)
    return rows


def report(rows, plan, matrix, results, args) -> str:
    lines = ["# Balance check", "", f"n={args.n} x {args.seeds} seed(s), dt={args.dt} ms", ""]
    names = ["live", "weak", "floor", "typical", "strong", "ceiling", "next_army"]
    lines += ["## Defender win % (life left %)", "", "| era | " + " | ".join(names) + " |",
              "|---" * (len(names) + 1) + "|"]
    for era, cells in plan.items():
        values = []
        for name in names:
            trials = results.get(cells[name]) if name in cells else None
            values.append(f"{win_pct(trials):.0f} ({statistics.mean(t.life_pct for t in trials):.0f})"
                          if trials else "-")
        lines.append(f"| {era} | " + " | ".join(values) + " |")
    for era, cells in matrix.items():
        towers = sorted({k.split("|")[0] for k in cells})
        critters = sorted({k.split("|")[1] for k in cells})
        lines += ["", f"## Matrix {era} (defender win %)", "", "| tower \\ critter | " + " | ".join(critters) + " |",
                  "|---" * (len(critters) + 1) + "|"]
        for tt in towers:
            lines.append(f"| {tt} | " + " | ".join(f"{win_pct(results[cells[f'{tt}|{c}']]):.0f}"
                                                  for c in critters) + " |")
    lines += ["", "## Criteria", "", "| criterion | era | check | value | target | result |", "|---|---|---|---|---|---|"]
    for r in rows:
        verdict = ("ok" if r["ok"] else "FAIL") + (" (info)" if r["info"] else "")
        lines.append(f"| {r['criterion']} | {r['era']} | {r['name']} | {r['value']:.0f} | {r['target']} | {verdict} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    args = parse_args()
    args.n = args.n or (20 if args.quick else 40)
    args.seeds = args.seeds or (1 if args.quick else 2)
    criteria = tuple(args.criteria or (QUICK_CRITERIA if args.quick else CRITERIA))
    eras = [e for e in ERA_ORDER if e in args.eras]
    targets = load_targets()
    if args.calibrate:
        print(f"calibration: {calibrate(eras, targets, args)}")
        return 0

    if args.solve:
        solve(eras, targets, args)
        return 0

    plan = plan_cells(eras, criteria, targets)
    matrix = plan_matrix(eras, targets) if "K5" in criteria else {}
    tasks: dict[tuple[Cell, int], None] = {}
    for group, n in ((plan, args.n), (matrix, args.matrix_n)):
        for cells in group.values():
            for cell in cells.values():
                seeds = args.seeds if group is plan else 1
                for seed in range(seeds):
                    for i in range(n):
                        tasks[(cell, (seed + 1) * 10_000 + i)] = None
    print(f"{len(tasks)} battles on {args.workers} worker(s)", file=sys.stderr, flush=True)
    results = simulate(list(tasks), targets, args.workers, args.dt)

    rows = evaluate(eras, criteria, targets, plan, matrix, results)
    text = report(rows, plan, matrix, results, args)
    out = REPO_ROOT / "data" / "balancing" / (time.strftime("%Y%m%d_%H%M%S") + "_check")
    out.mkdir(parents=True, exist_ok=True)
    (out / "report.md").write_text(text)
    (out / "results.json").write_text(json.dumps(
        {"args": vars(args), "rows": rows,
         "cells": [{**asdict(c), "trials": len(tr), "win": win_pct(tr),
                    "life": statistics.mean(t.life_pct for t in tr)} for c, tr in results.items()]},
        indent=1))
    print(text)
    failed = [r for r in rows if not r["ok"] and not r["info"]]
    print(f"{len(failed)} of {sum(not r['info'] for r in rows)} checks failed — {out}/report.md")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
