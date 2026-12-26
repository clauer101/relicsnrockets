"""battle_update carries changes only; the client computes positions in between."""

import asyncio

from gameserver.engine.battle_service import BattleService
from gameserver.models.battle import BattleState
from gameserver.models.critter import Critter
from gameserver.models.empire import Empire
from gameserver.models.hex import HexCoord

PATH = [HexCoord(q, 0) for q in range(11)]


def _setup() -> tuple[BattleService, BattleState, Critter]:
    battle = BattleState(
        bid=1, defender=Empire(uid=1, name="D"), attacker_uids=[2], attack_ids=[1], armies={},
        attacker_gains={2: {}}, structures={}, critter_path=PATH,
    )
    battle.observer_uids = {1}
    critter = Critter(cid=1, iid="X", path=PATH, speed=1.0, health=10.0)
    battle.critters[1] = critter
    return BattleService(items={}), battle, critter


def _send(service: BattleService, battle: BattleState) -> dict:
    sent: list[dict] = []

    async def send_fn(uid: int, msg: dict) -> bool:
        sent.append(msg)
        return True

    asyncio.run(service._broadcast(battle, send_fn))
    return sent[0]


def _walk(service: BattleService, battle: BattleState, critter: Critter, ms: float) -> None:
    service._move_critter(battle, critter, ms)
    battle.elapsed_ms += ms


def test_unchanged_critter_and_lists_are_omitted():
    service, battle, critter = _setup()
    first = _send(service, battle)
    assert first["new_critters"][0]["path_progress"] == 0.0
    assert first["focus_targets"] == []

    _walk(service, battle, critter, 150)
    update = _send(service, battle)
    assert update["critters"] == [] and update["new_critters"] == []
    assert "focus_targets" not in update and "debuffed_sids" not in update


def test_slow_sends_position_and_speed_at_start_and_end():
    service, battle, critter = _setup()
    _send(service, battle)

    critter.slow_remaining_ms, critter.slow_speed = 300.0, 0.5
    _walk(service, battle, critter, 150)
    (start,) = _send(service, battle)["critters"]
    assert start["speed"] == 0.5 and start["slow_remaining_ms"] == 150
    assert start["path_progress"] == 0.0075

    _walk(service, battle, critter, 150)
    (end,) = _send(service, battle)["critters"]
    assert end["speed"] == 1.0 and end["slow_remaining_ms"] == 0


def test_only_changed_fields_are_sent():
    service, battle, critter = _setup()
    _send(service, battle)
    critter.health = 7.0
    assert _send(service, battle)["critters"] == [{"cid": 1, "health": 7.0}]


def test_reset_resends_everything():
    service, battle, _ = _setup()
    _send(service, battle)
    battle.reset_sent_state()
    update = _send(service, battle)
    assert [c["cid"] for c in update["new_critters"]] == [1]
    assert update["focus_targets"] == []
