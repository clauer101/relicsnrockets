"""Shots whose flight is shorter than the broadcast interval must still reach the client once."""

import asyncio

from gameserver.engine.battle_service import BattleService
from gameserver.models.battle import BattleState
from gameserver.models.shot import Shot


def _broadcast(service: BattleService, battle: BattleState) -> list[dict]:
    sent: list[dict] = []

    async def send(uid: int, msg: dict) -> bool:
        sent.append(msg)
        return True

    asyncio.run(service._broadcast(battle, send))
    return sent[0]["shots"]


def test_shot_resolved_between_broadcasts_is_sent_once() -> None:
    service = BattleService()
    battle = BattleState(bid=1, defender=None, observer_uids={7})
    battle.pending_shots = [Shot(damage=1.0, target_cid=5, source_sid=3, flight_remaining_ms=100.0)]

    service._step_shots(battle, 150.0)

    assert _broadcast(service, battle) == [
        {"source_sid": 3, "target_cid": 5, "path_progress": 0.99, "instant": True}
    ]
    assert _broadcast(service, battle) == []


def test_reported_shot_is_not_repeated_on_arrival() -> None:
    service = BattleService()
    battle = BattleState(bid=1, defender=None, observer_uids={7})
    battle.pending_shots = [Shot(damage=1.0, target_cid=5, source_sid=3, flight_remaining_ms=600.0)]

    service._step_shots(battle, 300.0)
    assert [s.get("instant") for s in _broadcast(service, battle)] == [None]
    service._step_shots(battle, 400.0)
    assert _broadcast(service, battle) == []
