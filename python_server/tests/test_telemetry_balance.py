"""Per-unit battle rows and the balance comparison built from them."""
from __future__ import annotations

import pytest
from telemetry_helpers import make_battle, make_service

from gameserver.models.hex import HexCoord
from gameserver.models.structure import Structure
from gameserver.persistence.telemetry_queries import build_balance
from gameserver.persistence.telemetry_store import TelemetryStore


def _tower(sid: int) -> Structure:
    return Structure(
        sid=sid, iid="TOWER", position=HexCoord(sid, 0), damage=1.0, range=5,
        reload_time_ms=100.0, shot_speed=10.0,
    )


async def test_record_battle_writes_one_row_per_unit_type(tmp_path):
    service, empires, _ = await make_service(tmp_path)
    battle = make_battle(empires, spawned=10, killed=8, reached=2)
    battle.structures = {1: _tower(1), 2: _tower(2)}
    battle.tower_damage = {1: 30.0, 2: 10.0}
    battle.tower_kills = {1: 5, 2: 3}
    battle.critter_stats = {"GRUNT": {"spawned": 10.0, "killed": 8.0, "reached": 2.0, "life_damage": 2.0}}
    service.record_battle(battle, {}, [])
    await service.flush()

    rows = {r["side"]: r for r in await service._store.fetch_all("SELECT * FROM battle_units")}
    assert rows["tower"]["n"] == 2
    assert rows["tower"]["value"] == 200.0
    assert rows["tower"]["damage"] == 40.0
    assert rows["tower"]["kills"] == 8
    assert rows["critter"]["spawned"] == 10
    assert rows["critter"]["reached"] == 2
    assert rows["critter"]["value"] == 100.0
    await service.close()


async def _fill(path, towers, critters):
    store = TelemetryStore(str(path))
    await store.connect()
    rows = []
    for i in range(30):
        base = {"season": 1, "battle_key": f"b{i}", "defender_era": "stone", "is_ai": 0,
                "defender_won": 1}
        for iid, damage in towers.items():
            rows.append(("battle_units", base | {
                "side": "tower", "iid": iid, "era": "stone", "n": 1, "value": 100.0,
                "damage": damage, "kills": damage / 10}))
        for iid, (spawned, reached) in critters.items():
            rows.append(("battle_units", base | {
                "side": "critter", "iid": iid, "era": "stone", "n": spawned, "spawned": spawned,
                "killed": spawned - reached, "reached": reached, "life_damage": reached}))
    await store.write(rows)
    await store.close()


async def test_balance_flags_the_unit_that_carries_more_than_its_share(tmp_path):
    db = tmp_path / "telemetry.db"
    # Equal value per tower, but A deals three times as much as B.
    await _fill(db, {"A": 300.0, "B": 100.0, "C": 200.0}, {"FAST": (10, 6), "SLOW": (10, 2)})
    report = build_balance(db, 1, min_battles=20)

    towers = {t["iid"]: t for t in report["towers"]}
    assert towers["A"]["damage_index"] == pytest.approx(1.5)
    assert towers["A"]["flag"] == "strong"
    assert towers["B"]["flag"] == "weak"
    assert towers["C"]["flag"] is None
    assert report["towers"][0]["iid"] == "A"  # strongest first

    critters = {c["iid"]: c for c in report["critters"]}
    assert critters["FAST"]["reach_index"] == pytest.approx(1.5)
    assert critters["FAST"]["flag"] == "strong"
    assert critters["SLOW"]["flag"] == "weak"


async def test_balance_needs_enough_battles_and_a_known_scope(tmp_path):
    db = tmp_path / "telemetry.db"
    await _fill(db, {"A": 300.0, "B": 100.0}, {})
    assert build_balance(db, 1, min_battles=50)["towers"][0]["flag"] is None
    assert build_balance(db, 1, scope="ai")["towers"] == []
    with pytest.raises(ValueError):
        build_balance(db, 1, scope="bogus")
