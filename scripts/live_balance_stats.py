#!/usr/bin/env python3
"""live_balance_stats.py — Balance figures of a running game (read-only).

`battles` summarizes the AI battles in `ai_battle_log` per era (K7), `mazes` the
maps in a state snapshot: size, building tiles, path, tower coverage, boosts.

Usage:
    python3 scripts/live_balance_stats.py battles --db data/dev/gameserver.db --since 2026-12-22
    python3 scripts/live_balance_stats.py mazes --state data/dev/state.yaml
"""

from __future__ import annotations

import argparse
import sqlite3
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts.balance_core import ERA_ORDER, _coverage, build_structures, context

import yaml

from gameserver.engine.building_boost import boost_by_cell, find_boosters
from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
from gameserver.models.tile_types import BUILDING_TILE
from gameserver.util.eras import ERA_LABELS_EN


def quartiles(values: list[float]) -> str:
    if len(values) < 2:
        return "/".join(f"{v:.0f}" for v in values) or "-"
    return "/".join(f"{v:.0f}" for v in statistics.quantiles(values, n=4, method="inclusive"))


def battles(db: str, since: str, exclude: list[str]) -> None:
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    rows = con.execute(
        "SELECT defender_era, result, path_length, tower_count, life_start, life_end, "
        "critters_total, critters_killed, defender_name FROM ai_battle_log WHERE logged_at >= ?",
        (since,),
    ).fetchall()
    rows = [r for r in rows if r[8] not in exclude]
    print(f"{len(rows)} AI battles since {since or 'the beginning'} (quartiles p25/p50/p75)")
    print(f"{'era':<12}{'n':>6}{'def win':>9}{'path':>12}{'towers':>12}{'life':>12}{'life lost':>11}")
    for era in ERA_ORDER:
        rr = [r for r in rows if r[0] == ERA_LABELS_EN.get(era, era)]
        if not rr:
            continue
        win = 100 * sum(r[1] == "DEFENDER_WIN" for r in rr) / len(rr)
        lost = statistics.mean(100 * (r[4] - r[5]) / r[4] for r in rr if r[4])
        print(f"{era:<12}{len(rr):>6}{win:>8.0f}%{quartiles([r[2] for r in rr]):>12}"
              f"{quartiles([r[3] for r in rr]):>12}{quartiles([r[4] for r in rr]):>12}{lost:>10.0f}%")


def mazes(state_path: str) -> None:
    ctx = context()
    state = yaml.safe_load(Path(state_path).read_text())
    per_era: dict[str, list[tuple[float, ...]]] = {}
    for empire in state.get("empires", []):
        tiles = {f"{c['q']},{c['r']}": c["type"] for c in empire.get("hex_map") or []}
        structures = build_structures(tiles, ctx.items)
        path = find_path_from_spawn_to_castle(tiles) if structures else None
        if not empire.get("uid") or not path:
            continue
        era = ERA_ORDER[0]
        for iid, remaining in [*(empire.get("knowledge") or {}).items(), *(empire.get("buildings") or {}).items()]:
            item = ctx.items.get(iid)
            if remaining == 0 and item and item.era in ERA_ORDER and ERA_ORDER.index(item.era) > ERA_ORDER.index(era):
                if item.item_type.value in ("knowledge", "building"):
                    era = item.era
        building_tiles = sum(isinstance(v, dict) and v.get("type") == BUILDING_TILE for v in tiles.values())
        boosts = boost_by_cell(find_boosters(tiles, empire.get("buildings") or {}, ctx.upgrades))
        boosted = sum((s.position.q, s.position.r) in boosts for s in structures.values())
        per_era.setdefault(era, []).append((
            len(tiles), building_tiles, len(path) - 1, len(structures),
            statistics.mean(_coverage(s, path) for s in structures.values()), 100 * boosted / len(structures),
        ))
    print(f"{state_path} — medians per era (empires with towers)")
    print(f"{'era':<12}{'n':>4}{'tiles':>7}{'bldg':>6}{'path':>6}{'towers':>8}{'cover/tower':>13}{'boosted':>9}")
    for era in ERA_ORDER:
        rr = per_era.get(era)
        if not rr:
            continue
        m = [statistics.median(col) for col in zip(*rr)]
        print(f"{era:<12}{len(rr):>4}{m[0]:>7.0f}{m[1]:>6.0f}{m[2]:>6.0f}{m[3]:>8.0f}{m[4]:>13.1f}{m[5]:>8.0f}%")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    b = sub.add_parser("battles")
    b.add_argument("--db", required=True)
    b.add_argument("--since", default="", help="ISO date/time of the first battle to count.")
    b.add_argument("--exclude", nargs="*", default=["WorldE2E"], help="Defender names to skip (test users).")
    m = sub.add_parser("mazes")
    m.add_argument("--state", required=True)
    args = p.parse_args()
    if args.command == "battles":
        battles(args.db, args.since, args.exclude)
    else:
        mazes(args.state)


if __name__ == "__main__":
    main()
