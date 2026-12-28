"""Read-only analysis of ``telemetry.db``.

Uses the synchronous ``sqlite3`` module and the standard library only, so that
``scripts/telemetry_report.py`` and the admin endpoint share it.
"""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SERIES_FIELDS: tuple[str, ...] = (
    "culture", "gold", "culture_rank", "era_idx", "buildings_done", "knowledge_done",
    "towers", "tiles", "tower_value", "army_value", "ruler_level", "ruler_xp", "ai_heat",
)
MAX_POINTS = 400


def pick_epic(
    battles: list[dict[str, Any]],
    per_player_min: int,
    per_player_max: int,
    quality_percentile: float,
) -> list[dict[str, Any]]:
    """Select each player's most epic battles.

    A player's battles are those they defended or attacked in. They get their
    top K by score, K being the number of their battles at or above the
    season-wide ``quality_percentile``, clamped to the configured range.
    """
    if not battles:
        return []
    scores = sorted(b["epic_score"] for b in battles)
    threshold = scores[max(0, math.ceil(quality_percentile * len(scores)) - 1)]
    by_uid: dict[int, list[dict[str, Any]]] = {}
    for battle in battles:
        for uid in battle_participants(battle):
            by_uid.setdefault(uid, []).append(battle)
    picks: list[dict[str, Any]] = []
    for uid, own in sorted(by_uid.items()):
        own.sort(key=lambda b: (-b["epic_score"], b.get("ended_at") or 0))
        good = sum(1 for b in own if b["epic_score"] >= threshold)
        k = min(per_player_max, max(per_player_min, good))
        for rank, battle in enumerate(own[:k], start=1):
            picks.append({
                "season": battle.get("season"), "uid": uid, "rank": rank,
                "battle_key": battle["battle_key"], "bid": battle.get("bid"),
                "replay_key": battle.get("replay_key"), "epic_score": battle["epic_score"],
            })
    return picks


def battle_participants(battle: dict[str, Any]) -> set[int]:
    """Player uids of a ``battles`` row: the defender and all human attackers."""
    attackers = battle.get("attackers") or []
    if isinstance(attackers, str):
        attackers = json.loads(attackers)
    uids = {a["uid"] for a in attackers if not a.get("ai")}
    uids.add(battle["defender_uid"])
    return uids


def _connect(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5.0)
    con.row_factory = sqlite3.Row
    return con


def _rows(con: sqlite3.Connection, sql: str, params: tuple[Any, ...]) -> list[dict[str, Any]]:
    return [dict(r) for r in con.execute(sql, params)]


def list_seasons(db_path: Path, history_path: Path | None = None) -> list[int]:
    seasons: set[int] = set()
    for path in (db_path, history_path):
        if path is None or not path.exists():
            continue
        con = _connect(path)
        try:
            seasons.update(r[0] for r in con.execute("SELECT DISTINCT season FROM empire_samples"))
            seasons.update(r[0] for r in con.execute("SELECT DISTINCT season FROM events"))
        finally:
            con.close()
    return sorted(seasons)


def _series(con: sqlite3.Connection, season: int, bucket: int, before: float) -> list[dict[str, Any]]:
    # Files written by an older version may lack newer sample columns: read those as NULL.
    have = {row[1] for row in con.execute("PRAGMA table_info(empire_samples)")}
    fields = ", ".join(f if f in have else f"NULL AS {f}" for f in SERIES_FIELDS)
    # SQLite takes the bare columns from the row that holds MAX(ts).
    return _rows(
        con,
        f"SELECT uid, MAX(ts) AS ts, {fields} FROM empire_samples"
        " WHERE season = ? AND ts < ? GROUP BY uid, CAST(ts / ? AS INTEGER) ORDER BY ts",
        (season, before, bucket),
    )


def _relic_intervals(events: list[dict[str, Any]], now: float) -> list[dict[str, Any]]:
    open_by_key: dict[tuple[int, str], dict[str, Any]] = {}
    intervals: list[dict[str, Any]] = []
    for ev in events:
        key = (ev["uid"], ev["key"])
        if ev["kind"] == "artifact_gained":
            open_by_key[key] = {
                "uid": ev["uid"], "artifact": ev["key"], "from": ev["ts"],
                "to": None, "gained": ev["category"], "lost": None,
            }
        elif key in open_by_key:
            interval = open_by_key.pop(key)
            interval["to"], interval["lost"] = ev["ts"], ev["category"]
            intervals.append(interval)
    intervals.extend(open_by_key.values())
    for interval in intervals:
        interval["seconds"] = (interval["to"] or now) - interval["from"]
    return sorted(intervals, key=lambda i: i["from"])


def build_report(
    db_path: Path,
    season: int,
    history_path: Path | None = None,
    *,
    per_player_min: int = 3,
    per_player_max: int = 7,
    quality_percentile: float = 0.9,
) -> dict[str, Any]:
    """Aggregate everything the report script and the dashboard show for one season."""
    now = datetime.now(timezone.utc).timestamp()
    con = _connect(db_path)
    try:
        span = con.execute(
            "SELECT MIN(ts), MAX(ts) FROM empire_samples WHERE season = ?", (season,)
        ).fetchone()
        first_live = span[0] if span[0] is not None else float("inf")
        players = {r["uid"]: r for r in _rows(
            con, "SELECT uid, name, is_bot, joined_at FROM players WHERE season = ?", (season,))}
        history: list[dict[str, Any]] = []
        history_from: float | None = None
        if history_path is not None and history_path.exists():
            hist = _connect(history_path)
            try:
                history_from = hist.execute(
                    "SELECT MIN(ts) FROM empire_samples WHERE season = ?", (season,)
                ).fetchone()[0]
                history = _series(hist, season, 86400, first_live)
                for row in _rows(hist, "SELECT uid, name, is_bot, joined_at FROM players"
                                       " WHERE season = ?", (season,)):
                    players.setdefault(row["uid"], row)
            finally:
                hist.close()
        start = min(x for x in (history_from, span[0], now) if x is not None)
        bucket = max(600, int(((span[1] or now) - start) / MAX_POINTS) + 1)
        samples = history + _series(con, season, bucket, float("inf"))

        series: dict[int, list[dict[str, Any]]] = {}
        for row in samples:
            series.setdefault(row.pop("uid"), []).append(row)

        active_players: list[dict[str, Any]] = []
        # Season copies made by an older version have no server_samples table.
        if con.execute("SELECT 1 FROM sqlite_master WHERE name = 'server_samples'").fetchone():
            active_players = _rows(
                con,
                "SELECT MAX(ts) AS ts, CAST(ROUND(AVG(active_players)) AS INTEGER) AS count"
                " FROM server_samples WHERE season = ?"
                " GROUP BY CAST(ts / ? AS INTEGER) ORDER BY ts",
                (season, bucket),
            )

        events = _rows(con, "SELECT ts, kind, uid, other_uid, key, amount, category, data"
                            " FROM events WHERE season = ? ORDER BY ts, id", (season,))
        battles = _rows(con, "SELECT * FROM battles WHERE season = ? ORDER BY ended_at", (season,))
        activity = _rows(
            con,
            "SELECT uid, COUNT(*) AS samples, AVG(online) AS online_share,"
            " AVG(1 - build_busy) AS build_idle_share, AVG(1 - research_busy) AS research_idle_share,"
            " SUM(culture_rank = 1) AS samples_at_rank_1, AVG(gold) AS avg_gold,"
            " AVG(incoming_attacks > 0) AS under_attack_share"
            " FROM empire_samples WHERE season = ? GROUP BY uid",
            (season,),
        )
        heat = _rows(
            con,
            "SELECT CAST(strftime('%w', ts, 'unixepoch') AS INTEGER) AS weekday,"
            " CAST(strftime('%H', ts, 'unixepoch') AS INTEGER) AS hour, AVG(online) AS online_share,"
            " SUM(online) AS online_samples FROM empire_samples WHERE season = ?"
            " GROUP BY weekday, hour",
            (season,),
        )
    finally:
        con.close()

    spend_totals: dict[int, dict[str, float]] = {}
    spend_series: dict[int, list[dict[str, float]]] = {}
    spent: dict[int, float] = {}
    for ev in events:
        if ev["kind"] != "spend" or json.loads(ev["data"] or "{}").get("resource") != "gold":
            continue
        uid = ev["uid"]
        totals = spend_totals.setdefault(uid, {})
        totals[ev["category"]] = totals.get(ev["category"], 0.0) + ev["amount"]
        spent[uid] = spent.get(uid, 0.0) + ev["amount"]
        points = spend_series.setdefault(uid, [])
        if points and int(points[-1]["ts"] / bucket) == int(ev["ts"] / bucket):
            points[-1] = {"ts": ev["ts"], "spent": spent[uid]}
        else:
            points.append({"ts": ev["ts"], "spent": spent[uid]})

    kills: dict[int, int] = {}
    kill_series: dict[int, list[dict[str, float]]] = {}
    rivalries: dict[tuple[int, int], int] = {}
    for battle in battles:
        uid = battle["defender_uid"]
        kills[uid] = kills.get(uid, 0) + (battle["critters_killed"] or 0)
        points = kill_series.setdefault(uid, [])
        point = {"ts": battle["ended_at"], "kills": kills[uid]}
        if points and int(points[-1]["ts"] / bucket) == int(point["ts"] / bucket):
            points[-1] = point
        else:
            points.append(point)
        for attacker in json.loads(battle["attackers"] or "[]"):
            if not attacker.get("ai"):
                pair = (attacker["uid"], uid)
                rivalries[pair] = rivalries.get(pair, 0) + 1

    picks = pick_epic(battles, per_player_min, per_player_max, quality_percentile)
    by_key = {b["battle_key"]: b for b in battles}
    detail_keys = (
        "battle_key", "replay_key", "ended_at", "duration_s", "defender_uid", "defender_era",
        "is_ai", "defender_won", "critters_killed", "size_score", "coalition", "closeness",
        "relics_stolen", "epic_score",
    )
    epic_battles: dict[str, dict[str, Any]] = {}
    for pick in picks:
        battle = by_key[pick["battle_key"]]
        epic_battles[pick["battle_key"]] = {k: battle[k] for k in detail_keys} | {
            "attackers": json.loads(battle["attackers"] or "[]"),
        }

    return {
        "season": season,
        "seasons": list_seasons(db_path, history_path),
        "bucket_seconds": bucket,
        "players": players,
        "series": series,
        "spend_totals": spend_totals,
        "spend_series": spend_series,
        "kill_series": kill_series,
        "eras": [
            {"uid": e["uid"], "era": e["key"], "ts": e["ts"]}
            for e in events if e["kind"] == "era_reached"
        ],
        "phases": [{"phase": e["key"], "ts": e["ts"]} for e in events if e["kind"] == "season_phase"],
        "relics": _relic_intervals(
            [e for e in events if e["kind"] in ("artifact_gained", "artifact_lost")], now),
        "epic_picks": picks,
        "epic_battles": epic_battles,
        "battle_count": len(battles),
        "rivalries": [
            {"attacker": a, "defender": d, "battles": n}
            for (a, d), n in sorted(rivalries.items(), key=lambda kv: -kv[1])[:20]
        ],
        "active_players": active_players,
        "activity": activity,
        "online_heatmap": heat,
    }


BALANCE_SCOPES: dict[str, str] = {"all": "", "ai": " AND u.is_ai = 1", "player": " AND u.is_ai = 0"}


def _flag(index: float | None, battles: int, min_battles: int, tolerance: float) -> str | None:
    if index is None or battles < min_battles:
        return None
    if index > 1 + tolerance:
        return "strong"
    if index < 1 - tolerance:
        return "weak"
    return None


def _ratio(numerator: float, denominator: float) -> float | None:
    return numerator / denominator if denominator > 0 else None


def build_balance(
    db_path: Path,
    season: int,
    scope: str = "all",
    min_battles: int = 20,
    tolerance: float = 0.25,
) -> dict[str, Any]:
    """Compare every tower and critter type with its battle mates.

    The indices are relative within a battle, so strong defenders or attackers do
    not skew them: a tower's index is its damage divided by the damage it would
    have dealt had it taken its gold-value share of the battle's total. A critter's
    index is its reach count divided by what it would reach at the average reach
    rate of its battles. Above 1 means it carries more than its share.
    """
    if scope not in BALANCE_SCOPES:
        raise ValueError(f"scope must be one of {sorted(BALANCE_SCOPES)}")
    filter_sql = BALANCE_SCOPES[scope]
    con = _connect(db_path)
    try:
        towers = _rows(
            con,
            "WITH tot AS (SELECT battle_key, SUM(damage) AS td, SUM(kills) AS tk, SUM(value) AS tv"
            " FROM battle_units WHERE season = ? AND side = 'tower' GROUP BY battle_key)"
            " SELECT u.iid, u.era, COUNT(*) AS battles, SUM(u.n) AS placed, SUM(u.value) AS value,"
            " SUM(u.damage) AS damage, SUM(u.kills) AS kills, AVG(u.defender_won) AS win_share,"
            " SUM(CASE WHEN tot.tv > 0 THEN tot.td * u.value / tot.tv ELSE 0 END) AS expected_damage,"
            " SUM(CASE WHEN tot.tv > 0 THEN tot.tk * u.value / tot.tv ELSE 0 END) AS expected_kills"
            " FROM battle_units u JOIN tot USING (battle_key)"
            f" WHERE u.season = ? AND u.side = 'tower'{filter_sql} GROUP BY u.iid, u.era",
            (season, season),
        )
        critters = _rows(
            con,
            "WITH tot AS (SELECT battle_key, SUM(spawned) AS sp, SUM(reached) AS rc,"
            " SUM(killed) AS kl FROM battle_units WHERE season = ? AND side = 'critter'"
            " GROUP BY battle_key)"
            " SELECT u.iid, u.era, COUNT(*) AS battles, SUM(u.spawned) AS spawned,"
            " SUM(u.killed) AS killed, SUM(u.reached) AS reached, SUM(u.life_damage) AS life_damage,"
            " AVG(u.defender_won) AS win_share,"
            " SUM(CASE WHEN tot.sp > 0 THEN u.spawned * 1.0 * tot.rc / tot.sp ELSE 0 END)"
            " AS expected_reached"
            " FROM battle_units u JOIN tot USING (battle_key)"
            f" WHERE u.season = ? AND u.side = 'critter'{filter_sql} GROUP BY u.iid, u.era",
            (season, season),
        )
        battle_count = con.execute(
            "SELECT COUNT(DISTINCT u.battle_key) FROM battle_units u WHERE u.season = ?"
            + filter_sql, (season,)).fetchone()[0]
    finally:
        con.close()

    for row in towers:
        row["damage_per_gold"] = _ratio(row["damage"], row["value"])
        row["damage_index"] = _ratio(row["damage"], row["expected_damage"])
        row["kills_index"] = _ratio(row["kills"], row["expected_kills"])
        row["flag"] = _flag(row["damage_index"], row["battles"], min_battles, tolerance)
    for row in critters:
        row["reach_rate"] = _ratio(row["reached"], row["spawned"])
        row["kill_rate"] = _ratio(row["killed"], row["spawned"])
        row["reach_index"] = _ratio(row["reached"], row["expected_reached"])
        row["flag"] = _flag(row["reach_index"], row["battles"], min_battles, tolerance)

    def order(rows: list[dict[str, Any]], key: str) -> list[dict[str, Any]]:
        return sorted(rows, key=lambda r: (r[key] is None, -(r[key] or 0.0)))

    return {
        "season": season, "scope": scope, "min_battles": min_battles, "tolerance": tolerance,
        "battle_count": battle_count,
        "towers": order(towers, "damage_index"),
        "critters": order(critters, "reach_index"),
    }
