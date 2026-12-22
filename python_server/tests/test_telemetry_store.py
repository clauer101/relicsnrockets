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
