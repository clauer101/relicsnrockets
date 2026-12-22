"""Epic battles: score components, per-player selection and replay pins."""
from __future__ import annotations

import gzip
import json
import os
import time

import pytest

from gameserver.engine import global_state
from gameserver.persistence.replay import cleanup_old_replays, load_replay
from gameserver.persistence.telemetry_queries import pick_epic

from telemetry_helpers import make_battle, make_service


@pytest.fixture(autouse=True)
def reset_global_state():
    global_state.reset()
    yield
    global_state.reset()


def _row(key: int, score: float, defender: int = 1, attackers: tuple[int, ...] = (2,)) -> dict:
    return {
        "season": 1, "battle_key": str(key), "bid": key, "defender_uid": defender,
        "attackers": [{"uid": u, "ai": False} for u in attackers],
        "epic_score": score, "ended_at": key,
    }


def _count(picks: list[dict], uid: int) -> int:
    return sum(1 for p in picks if p["uid"] == uid)


def test_pick_count_is_clamped():
    many = [_row(i, 100.0) for i in range(20)]
    assert _count(pick_epic(many, 3, 7, 0.9), 1) == 7
    # One outstanding battle among dull ones still yields the minimum of three.
    dull = [_row(i, 1.0) for i in range(20)] + [_row(99, 50.0)]
    picks = pick_epic(dull, 3, 7, 0.99)
    assert _count(picks, 1) == 3
    assert picks[0]["battle_key"] == "99"
    assert _count(pick_epic([_row(1, 1.0), _row(2, 2.0)], 3, 7, 0.9), 1) == 2


def test_shared_battle_counts_for_every_participant():
    picks = pick_epic([_row(1, 5.0, defender=1, attackers=(2, 3))], 3, 7, 0.9)
    assert {p["uid"] for p in picks} == {1, 2, 3}


async def test_score_components(tmp_path):
    service, empires, _ = await make_service(tmp_path, empires=3)
    close = make_battle(empires, attackers=(2, 3), reached=2, killed=8)
    close.defender_life_at_end = 1.0
    service.record_battle(close, {}, [("RELIC", 2)])
    service.record_battle(make_battle(empires, bid=2, won=False, killed=9), {}, [])
    service.record_battle(make_battle(empires, bid=3), {}, [])
    await service.flush()
    rows = await service._store.fetch_all("SELECT * FROM battles ORDER BY bid")

    assert rows[0]["coalition"] == 1
    assert rows[0]["closeness"] == pytest.approx(0.9)
    assert rows[0]["relics_stolen"] == 1
    assert rows[0]["size_score"] == pytest.approx(1.0)  # equals the era median
    assert rows[0]["epic_score"] == pytest.approx(1.0 + 1.0 + 1.5 * 0.9 + 2.0)
    assert rows[1]["closeness"] == pytest.approx(0.9)
    assert rows[2]["closeness"] == 0.0  # nothing got through
    await service.close()


async def test_crashed_battle_has_no_row(tmp_path):
    service, empires, _ = await make_service(tmp_path)
    service.record_battle(make_battle(empires), {}, [], crashed=True)
    await service.flush()
    assert await service._store.fetch_all("SELECT * FROM battles") == []
    await service.close()


async def test_candidates_pin_and_unpin_replays(tmp_path):
    service, empires, gc = await make_service(tmp_path)
    gc.telemetry.epic.per_player_min = 1
    gc.telemetry.epic.per_player_max = 1
    gc.telemetry.epic.candidate_buffer = 0
    replays = tmp_path / "replays"
    replays.mkdir()

    def _record(key: str, critters: float) -> None:
        path = replays / f"{key}.ndjson.gz"
        path.write_bytes(gzip.compress((json.dumps({"bid": 1}) + "\n").encode()))
        service.record_battle(
            make_battle(empires, critters=critters), {}, [],
            replay_path=path, replay_key=key)

    _record("small", 5)
    assert (replays / "epic" / "small.ndjson.gz").exists()
    _record("big", 500)
    assert (replays / "epic" / "big.ndjson.gz").exists()
    assert not (replays / "epic" / "small.ndjson.gz").exists()

    old = time.time() - 30 * 86400
    os.utime(replays / "big.ndjson.gz", (old, old))
    assert cleanup_old_replays(str(replays)) == 1
    assert load_replay("big", str(replays)) == {"bid": 1, "events": []}

    await service.archive(tmp_path / "results", season=1)
    assert (tmp_path / "results" / "epic_replays" / "big.ndjson.gz").exists()
    assert (tmp_path / "results" / "telemetry.db").exists()
    picks = await service._store.fetch_all("SELECT uid, battle_key FROM epic_battles ORDER BY uid")
    assert picks == [{"uid": 1, "battle_key": "big"}, {"uid": 2, "battle_key": "big"}]
    pinned = await service._store.fetch_all(
        "SELECT battle_key, replay_pinned FROM battles ORDER BY battle_key")
    assert [p["replay_pinned"] for p in pinned] == [1, 0]
    await service.close()
