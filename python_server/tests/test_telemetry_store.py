"""TelemetryStore: schema, batched writes, upserts and VACUUM INTO."""
from __future__ import annotations

import sqlite3

from gameserver.persistence.telemetry_store import TelemetryStore


async def test_write_upsert_and_copy(tmp_path):
    store = TelemetryStore(str(tmp_path / "telemetry.db"))
    await store.connect()
    await store.write([
        ("events", {"season": 1, "ts": 1.0, "kind": "spend", "uid": 4, "amount": 5.0}),
        ("players", {"season": 1, "uid": 4, "name": "A", "joined_at": 1.0}),
        ("players", {"season": 1, "uid": 4, "name": "B"}),
        ("battles", {"season": 1, "battle_key": "k", "replay_pinned": 1}),
        ("unpin", {"season": 1, "battle_key": "k"}),
    ])
    players = await store.fetch_all("SELECT name, joined_at FROM players")
    assert players == [{"name": "B", "joined_at": 1.0}]
    assert (await store.fetch_all("SELECT replay_pinned FROM battles"))[0]["replay_pinned"] == 0

    copy = tmp_path / "results" / "telemetry.db"
    await store.vacuum_into(copy)
    await store.vacuum_into(copy)  # replaces an existing copy
    await store.close()
    assert sqlite3.connect(copy).execute("SELECT COUNT(*) FROM events").fetchone() == (1,)


async def test_connect_adds_columns_missing_in_an_older_database(tmp_path):
    path = tmp_path / "telemetry.db"
    old = sqlite3.connect(path)
    old.execute("CREATE TABLE empire_samples (season, ts, uid, culture)")
    old.execute("INSERT INTO empire_samples VALUES (1, 1.0, 4, 10.0)")
    old.commit()
    old.close()

    store = TelemetryStore(str(path))
    await store.connect()
    await store.write([("empire_samples", {"season": 1, "ts": 2.0, "uid": 4, "ruler_xp": 12.5})])
    rows = await store.fetch_all("SELECT ruler_xp FROM empire_samples ORDER BY ts")
    assert [r["ruler_xp"] for r in rows] == [None, 12.5]
    await store.close()
