#!/usr/bin/env python3
"""telemetry_report.py — Season report from telemetry.db (read-only).

Prints a Markdown summary and, with --out, writes one CSV per topic.

Usage:
    python3 scripts/telemetry_report.py --db data/dev/telemetry.db
    python3 scripts/telemetry_report.py --db data/prod/telemetry.db --season 7 --out /tmp/s7
"""

from __future__ import annotations

import argparse
import csv
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "python_server" / "src"))

from gameserver.persistence.telemetry_queries import build_report, list_seasons


def _when(ts: float | None) -> str:
    if ts is None:
        return "-"
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d %H:%M")


def tables(report: dict[str, Any]) -> dict[str, tuple[list[str], list[list[Any]]]]:
    """Report topics as ``name → (header, rows)``."""
    players = report["players"]

    def name(uid: int) -> str:
        return players.get(uid, {}).get("name") or f"uid:{uid}"

    standings = sorted(report["series"].items(), key=lambda kv: -(kv[1][-1]["culture"] or 0))
    spend_keys = sorted({k for totals in report["spend_totals"].values() for k in totals})
    relic_hours: dict[int, float] = {}
    for interval in report["relics"]:
        relic_hours[interval["uid"]] = relic_hours.get(interval["uid"], 0.0) + interval["seconds"] / 3600

    out: dict[str, tuple[list[str], list[list[Any]]]] = {
        "standings": (
            ["player", "culture", "gold", "era", "buildings", "research", "towers", "tiles",
             "critters_killed", "relic_hours"],
            [[name(uid), rows[-1]["culture"], rows[-1]["gold"], rows[-1]["era_idx"],
              rows[-1]["buildings_done"], rows[-1]["knowledge_done"], rows[-1]["towers"],
              rows[-1]["tiles"],
              (report["kill_series"].get(uid) or [{"kills": 0}])[-1]["kills"],
              round(relic_hours.get(uid, 0.0), 1)]
             for uid, rows in standings],
        ),
        "series": (
            ["time", "player", "culture", "gold", "rank", "buildings", "research", "towers"],
            [[_when(r["ts"]), name(uid), r["culture"], r["gold"], r["culture_rank"],
              r["buildings_done"], r["knowledge_done"], r["towers"]]
             for uid, rows in report["series"].items() for r in rows],
        ),
        "gold_spent": (
            ["player", *spend_keys, "total"],
            [[name(uid), *[round(t.get(k, 0)) for k in spend_keys], round(sum(t.values()))]
             for uid, t in sorted(report["spend_totals"].items(), key=lambda kv: -sum(kv[1].values()))],
        ),
        "eras": (
            ["time", "player", "era"],
            [[_when(e["ts"]), name(e["uid"]), e["era"]] for e in report["eras"]],
        ),
        "relics": (
            ["relic", "player", "from", "to", "hours", "gained", "lost"],
            [[i["artifact"], name(i["uid"]), _when(i["from"]), _when(i["to"]),
              round(i["seconds"] / 3600, 1), i["gained"], i["lost"] or "-"]
             for i in report["relics"]],
        ),
        "epic_battles": (
            ["player", "rank", "score", "time", "defender", "attackers", "defender_won", "replay"],
            [[name(p["uid"]), p["rank"], round(p["epic_score"], 2), _when(b["ended_at"]),
              name(b["defender_uid"]),
              " + ".join("AI" if a["ai"] else name(a["uid"]) for a in b["attackers"]),
              bool(b["defender_won"]), b["replay_key"] or "-"]
             for p in report["epic_picks"] for b in [report["epic_battles"][p["battle_key"]]]],
        ),
        "activity": (
            ["player", "online_%", "build_idle_%", "research_idle_%", "under_attack_%",
             "samples_at_rank_1", "avg_gold"],
            [[name(a["uid"]), *[round(100 * (a[k] or 0)) for k in (
                "online_share", "build_idle_share", "research_idle_share", "under_attack_share")],
              a["samples_at_rank_1"], round(a["avg_gold"] or 0)]
             for a in report["activity"]],
        ),
        "rivalries": (
            ["attacker", "defender", "battles"],
            [[name(r["attacker"]), name(r["defender"]), r["battles"]] for r in report["rivalries"]],
        ),
    }
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--db", type=Path, default=Path("data/dev/telemetry.db"))
    parser.add_argument("--history", type=Path, help="backfill database (default: next to --db)")
    parser.add_argument("--season", type=int, help="default: the newest one")
    parser.add_argument("--out", type=Path, help="write one CSV per topic into this folder")
    parser.add_argument("--limit", type=int, default=30, help="rows per table in the summary")
    args = parser.parse_args()

    if not args.db.exists():
        sys.exit(f"{args.db} not found")
    history = args.history or args.db.with_name("telemetry_history.db")
    seasons = list_seasons(args.db, history)
    if not seasons:
        sys.exit("No telemetry recorded yet")
    season = args.season or seasons[-1]
    report = build_report(args.db, season, history)

    print(f"# Season {season} telemetry\n\n{report['battle_count']} battles recorded.")
    for topic, (header, rows) in tables(report).items():
        if args.out:
            args.out.mkdir(parents=True, exist_ok=True)
            with (args.out / f"{topic}.csv").open("w", newline="", encoding="utf-8") as handle:
                writer = csv.writer(handle)
                writer.writerow(header)
                writer.writerows(rows)
        if topic == "series":
            continue
        print(f"\n## {topic} ({len(rows)})\n")
        print("| " + " | ".join(header) + " |")
        print("|" + "---|" * len(header))
        for row in rows[:args.limit]:
            print("| " + " | ".join(str(v) for v in row) + " |")


if __name__ == "__main__":
    main()
