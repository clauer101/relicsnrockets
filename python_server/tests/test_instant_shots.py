"""Every shot reaches the client exactly once, with the flight time it still needs."""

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


def _fire(battle: BattleState, flight_ms: float) -> None:
    """Put a shot into the battle the way _step_towers does."""
    shot = Shot(damage=1.0, target_cid=5, source_sid=3, flight_remaining_ms=flight_ms)
    battle.pending_shots.append(shot)
    battle.new_shots.append(shot)


def test_shot_resolved_between_broadcasts_is_still_sent() -> None:
    service = BattleService()
    battle = BattleState(bid=1, defender=None, observer_uids={7})
    _fire(battle, 100.0)

    service._step_shots(battle, 150.0)

    assert _broadcast(service, battle) == [{"source_sid": 3, "target_cid": 5, "flight_ms": 0}]
    assert _broadcast(service, battle) == []


def test_shot_in_flight_is_not_repeated() -> None:
    service = BattleService()
    battle = BattleState(bid=1, defender=None, observer_uids={7})
    _fire(battle, 600.0)

    service._step_shots(battle, 150.0)
    assert _broadcast(service, battle) == [{"source_sid": 3, "target_cid": 5, "flight_ms": 450}]
    service._step_shots(battle, 150.0)
    assert _broadcast(service, battle) == []
    service._step_shots(battle, 400.0)
    assert _broadcast(service, battle) == []
    assert battle.pending_shots == []
