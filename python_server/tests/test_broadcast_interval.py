"""run_battle sends battle_update at broadcast_interval_ms, not on every tick."""

import asyncio

from gameserver.engine.battle_service import BattleService
from gameserver.models.battle import BattleState


def test_broadcasts_once_per_interval_and_on_the_finishing_tick():
    service = BattleService(items={})
    battle = BattleState(bid=1, defender=None, attacker_uids=[2])
    battle.observer_uids = {2}
    ticks = 0

    def tick(b: BattleState, dt_ms: float) -> None:
        nonlocal ticks
        ticks += 1
        b.elapsed_ms += 100.0
        b.broadcast_timer_ms -= 100.0
        if ticks == 11:
            b.is_finished = True
            b.keep_alive = False

    sent_at: list[float] = []

    async def send(uid: int, data: dict) -> bool:
        sent_at.append(data["elapsed_ms"])
        return True

    service.tick = tick  # type: ignore[method-assign]
    asyncio.run(service.run_battle(battle, send, broadcast_interval_ms=250.0))

    # due at 250, 500, 750, 1000 ms (sent on the first tick past it), plus the final tick
    assert sent_at == [300.0, 500.0, 800.0, 1000.0, 1100.0]
