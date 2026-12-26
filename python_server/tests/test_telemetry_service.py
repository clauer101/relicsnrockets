"""TelemetryService: buffer, samples, eras, season attribution and relics."""
from __future__ import annotations

import pytest

from gameserver.engine import global_state

from telemetry_helpers import make_service


@pytest.fixture(autouse=True)
def reset_global_state():
    global_state.reset()
    yield
    global_state.reset()


async def _events(service, kind: str) -> list[dict]:
    await service.flush()
    return await service._store.fetch_all("SELECT * FROM events WHERE kind = ?", (kind,))


async def test_buffer_drops_oldest_when_full(tmp_path):
    service, _, gc = await make_service(tmp_path)
    gc.telemetry.max_buffer_rows = 3
    for amount in range(1, 6):
        service.spend(1, "tile", amount)
    assert service.status()["buffered"] == 3
    assert service.dropped == 2
    assert [e["amount"] for e in await _events(service, "spend")] == [3, 4, 5]
    await service.close()


async def test_failed_flush_keeps_rows(tmp_path):
    service, _, _ = await make_service(tmp_path)
    service.spend(1, "tile", 7)
    write = service._store.write

    async def _broken(rows):
        raise OSError("disk")

    service._store.write = _broken
    await service.flush()
    assert service.status()["buffered"] == 1
    service._store.write = write
    assert len(await _events(service, "spend")) == 1
    await service.close()


async def test_sample_rows_and_relic_intervals(tmp_path):
    service, empires, _ = await make_service(tmp_path)
    one, two = empires.get(1), empires.get(2)
    one.resources["culture"], two.resources["culture"] = 10.0, 20.0
    one.hex_map = {"0,0": "TOWER", "1,0": "empty"}
    one.artifacts = ["RELIC"]

    await service.sample_now()
    await service.sample_now()  # an open interval is not opened twice
    await service.flush()

    rows = await service._store.fetch_all(
        "SELECT * FROM empire_samples WHERE uid = 1 ORDER BY ts")
    assert rows[0]["culture_rank"] == 2
    assert rows[0]["towers"] == 1
    assert rows[0]["tower_value"] == 100.0
    assert [e["category"] for e in await _events(service, "artifact_gained")] == ["observed"]

    one.artifacts.clear()
    two.artifacts.append("RELIC")
    service.artifact_transfer("RELIC", 1, 2, "battle")
    await service.sample_now()
    assert [e["uid"] for e in await _events(service, "artifact_lost")] == [1]

    await service.archive(tmp_path / "results", season=1)
    lost = await _events(service, "artifact_lost")
    assert (lost[-1]["uid"], lost[-1]["category"]) == (2, "season_end")
    await service.close()


async def test_active_player_count_is_sampled(tmp_path):
    from gameserver.persistence.telemetry_queries import build_report

    service, _, _ = await make_service(tmp_path, empires=3)

    async def _active() -> set[int]:
        return {1, 3, 99}  # 99 has an account but no empire

    service._active_uids = _active
    await service.sample_now()
    await service.flush()

    rows = await service._store.fetch_all("SELECT * FROM server_samples")
    assert [r["active_players"] for r in rows] == [2]
    season = rows[0]["season"]
    await service.close()
    report = build_report(tmp_path / "telemetry.db", season)
    assert [r["count"] for r in report["active_players"]] == [2]


def test_never_seen_and_long_gone_players_are_inactive():
    from datetime import datetime, timedelta, timezone

    from gameserver.network.rest_api import is_active_player

    now = datetime.now(timezone.utc)
    assert not is_active_player("")
    assert not is_active_player(str(now - timedelta(days=8)))
    assert is_active_player(str(now - timedelta(days=6)))


async def test_era_reached_once_and_rally_start(tmp_path):
    service, empires, _ = await make_service(tmp_path)
    empire = empires.get(1)
    empire.knowledge["BRONZE_K"] = 0.0
    service.on_item_completed(1, "BRONZE_K")
    service.on_item_completed(1, "BRONZE_K")
    global_state.try_set_end_criterion_activated(empire_uid=1)
    service.on_item_completed(1, "WONDER")
    service.on_item_completed(1, "WONDER")

    eras = await _events(service, "era_reached")
    assert [e["key"] for e in eras] == ["bronze"]
    assert [e["key"] for e in await _events(service, "season_phase")] == ["rally_started"]
    await service.close()


async def test_season_after_wipe_and_paused_sampler(tmp_path):
    service, _, _ = await make_service(tmp_path)
    global_state.set_season(6, "S6")
    global_state.set_season_reset_triggered(True)
    await service.sample_now()
    global_state.set_season_wipe_done(True)
    service.player_joined(3, "New")
    await service.flush()

    assert await service._store.fetch_all("SELECT * FROM empire_samples") == []
    assert [e["season"] for e in await _events(service, "player_joined")] == [7]
    await service.close()


def test_report_reads_a_history_file_without_newer_columns(tmp_path):
    import sqlite3

    from gameserver.persistence.telemetry_queries import build_report
    from gameserver.persistence.telemetry_store import SCHEMA

    live = sqlite3.connect(tmp_path / "telemetry.db")
    live.executescript(SCHEMA)
    live.commit()
    live.close()
    old = sqlite3.connect(tmp_path / "telemetry_history.db")
    old.executescript(SCHEMA)
    old.execute("ALTER TABLE empire_samples DROP COLUMN ruler_xp")
    old.execute("INSERT INTO empire_samples (season, ts, uid, culture) VALUES (1, 1000.0, 4, 5.0)")
    old.commit()
    old.close()

    report = build_report(tmp_path / "telemetry.db", 1, tmp_path / "telemetry_history.db")
    assert report["series"][4][0]["culture"] == 5.0
    assert report["series"][4][0]["ruler_xp"] is None
