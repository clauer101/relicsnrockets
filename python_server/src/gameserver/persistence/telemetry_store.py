"""Telemetry database — append-only season facts in their own SQLite file.

Separate from ``gameserver.db``: every row carries a ``season`` column, nothing
is ever wiped, and copies are made with ``VACUUM INTO``. See docs/TELEMETRY.md.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import aiosqlite

log = logging.getLogger(__name__)

SAMPLE_COLUMNS: tuple[str, ...] = (
    "season", "ts", "uid", "culture", "gold", "life", "max_life", "culture_rate",
    "gold_rate", "era_idx", "buildings_done", "knowledge_done", "build_busy",
    "research_busy", "towers", "tower_value", "tiles", "path_len", "merchants",
    "scientists", "artists", "artifacts", "ruler_level", "ruler_xp", "armies", "army_value",
    "workshop_levels", "ai_heat", "incoming_attacks", "online", "culture_rank",
)
SERVER_SAMPLE_COLUMNS: tuple[str, ...] = ("season", "ts", "active_players")
EVENT_COLUMNS: tuple[str, ...] = (
    "season", "ts", "kind", "uid", "other_uid", "key", "amount", "category", "data",
)
BATTLE_COLUMNS: tuple[str, ...] = (
    "season", "battle_key", "bid", "replay_key", "ended_at", "duration_s",
    "defender_uid", "defender_era", "is_ai", "n_human_attackers", "attackers",
    "defender_won", "life_lost", "life_end", "max_life", "critters_spawned",
    "critters_killed", "critters_reached", "waves", "towers", "tower_value",
    "def_gold_earned", "loot", "antifarm", "ruler_reached", "size_score",
    "coalition", "closeness", "relics_stolen", "epic_score", "replay_pinned",
)
UNIT_COLUMNS: tuple[str, ...] = (
    "season", "battle_key", "side", "iid", "era", "defender_era", "is_ai", "defender_won",
    "n", "value", "damage", "kills", "spawned", "killed", "reached", "life_damage",
)
EPIC_COLUMNS: tuple[str, ...] = (
    "season", "uid", "battle_key", "bid", "replay_key", "rank", "epic_score",
)

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS empire_samples ({", ".join(SAMPLE_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_samples_season_uid ON empire_samples(season, uid, ts);
CREATE TABLE IF NOT EXISTS server_samples ({", ".join(SERVER_SAMPLE_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_server_samples_season ON server_samples(season, ts);
CREATE TABLE IF NOT EXISTS players (
    season INTEGER NOT NULL, uid INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '',
    is_bot INTEGER NOT NULL DEFAULT 0, joined_at REAL, PRIMARY KEY (season, uid)
);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, {", ".join(EVENT_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_events_season_kind ON events(season, kind, ts);
CREATE INDEX IF NOT EXISTS ix_events_season_uid ON events(season, uid, ts);
CREATE TABLE IF NOT EXISTS battles (id INTEGER PRIMARY KEY AUTOINCREMENT, {", ".join(BATTLE_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_battles_season_def ON battles(season, defender_uid);
CREATE INDEX IF NOT EXISTS ix_battles_key ON battles(battle_key);
CREATE TABLE IF NOT EXISTS battle_units ({", ".join(UNIT_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_units_season_iid ON battle_units(season, side, iid);
CREATE INDEX IF NOT EXISTS ix_units_key ON battle_units(battle_key);
CREATE TABLE IF NOT EXISTS epic_battles ({", ".join(EPIC_COLUMNS)});
CREATE INDEX IF NOT EXISTS ix_epic_season ON epic_battles(season, uid, rank);
"""

_TABLES: dict[str, tuple[str, ...]] = {
    "empire_samples": SAMPLE_COLUMNS,
    "server_samples": SERVER_SAMPLE_COLUMNS,
    "events": EVENT_COLUMNS,
    "battles": BATTLE_COLUMNS,
    "epic_battles": EPIC_COLUMNS,
    "battle_units": UNIT_COLUMNS,
}


def _insert_sql(table: str) -> str:
    columns = _TABLES[table]
    return (f"INSERT INTO {table} ({', '.join(columns)})"
            f" VALUES ({', '.join('?' for _ in columns)})")


class TelemetryStore:
    """Async wrapper around ``telemetry.db``."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._conn: aiosqlite.Connection | None = None

    async def connect(self) -> None:
        self._conn = await aiosqlite.connect(self.db_path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL")
        await self._conn.execute("PRAGMA synchronous=NORMAL")
        await self._conn.executescript(SCHEMA)
        await self._add_missing_columns()
        await self._conn.commit()
        log.info("Telemetry database connected: %s", self.db_path)

    async def _add_missing_columns(self) -> None:
        """Databases created by an older version lack newly added sample columns."""
        assert self._conn is not None
        async with self._conn.execute("PRAGMA table_info(empire_samples)") as cur:
            have = {row[1] for row in await cur.fetchall()}
        for column in SAMPLE_COLUMNS:
            if column not in have:
                await self._conn.execute(f"ALTER TABLE empire_samples ADD COLUMN {column}")

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    async def write(self, rows: list[tuple[str, dict[str, Any]]]) -> None:
        """Write buffered ``(table, row)`` pairs in one transaction.

        Besides the insert tables, ``players`` rows are upserted and ``unpin``
        rows clear ``battles.replay_pinned``.
        """
        assert self._conn is not None
        if not rows:
            return
        batches: dict[str, list[dict[str, Any]]] = {}
        for table, row in rows:
            batches.setdefault(table, []).append(row)
        try:
            for table, columns in _TABLES.items():
                if table in batches:
                    await self._conn.executemany(
                        _insert_sql(table),
                        [tuple(row.get(c) for c in columns) for row in batches[table]],
                    )
            if "players" in batches:
                await self._conn.executemany(
                    "INSERT INTO players (season, uid, name, is_bot, joined_at)"
                    " VALUES (?, ?, ?, ?, ?) ON CONFLICT(season, uid) DO UPDATE SET"
                    " name = excluded.name, is_bot = excluded.is_bot,"
                    " joined_at = COALESCE(players.joined_at, excluded.joined_at)",
                    [(r["season"], r["uid"], r.get("name", ""), r.get("is_bot", 0),
                      r.get("joined_at")) for r in batches["players"]],
                )
            if "unpin" in batches:
                await self._conn.executemany(
                    "UPDATE battles SET replay_pinned = 0 WHERE season = ? AND battle_key = ?",
                    [(r["season"], r["battle_key"]) for r in batches["unpin"]],
                )
            await self._conn.commit()
        except Exception:
            await self._conn.rollback()
            raise

    async def fetch_all(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        assert self._conn is not None
        async with self._conn.execute(sql, params) as cur:
            return [dict(row) for row in await cur.fetchall()]

    async def replace_epic_battles(self, season: int, rows: list[dict[str, Any]]) -> None:
        assert self._conn is not None
        await self._conn.execute("DELETE FROM epic_battles WHERE season = ?", (season,))
        await self._conn.executemany(
            _insert_sql("epic_battles"),
            [tuple(row.get(c) for c in EPIC_COLUMNS) for row in rows],
        )
        await self._conn.commit()

    async def vacuum_into(self, target: Path) -> None:
        """Write a consistent copy of the database to ``target`` (replaced if present)."""
        assert self._conn is not None
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".tmp")
        tmp.unlink(missing_ok=True)
        await self._conn.commit()
        await self._conn.execute("VACUUM INTO ?", (str(tmp),))
        tmp.replace(target)
