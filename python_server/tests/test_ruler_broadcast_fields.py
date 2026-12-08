"""battle_update.new_critters carries is_ruler and owner_uid (3D world "Ruler mode" camera)."""

import pytest

from gameserver.engine.battle_service import BattleService
from gameserver.models.army import Army, CritterWave
from gameserver.models.battle import BattleState
from gameserver.models.critter import Critter
from gameserver.models.empire import Empire
from gameserver.models.hex import HexCoord


def _battle() -> BattleState:
    defender = Empire(uid=1, name="Defender")
    defender.resources["life"] = 5.0
    wave = CritterWave(wave_id=1, iid="X", slots=1, num_critters_spawned=1, next_critter_ms=500)
    return BattleState(
        bid=7,
        defender=defender,
        attacker_uids=[2],
        attack_ids=[1],
        armies={1: Army(aid=1, uid=2, name="A", waves=[wave])},
        attacker_gains={2: {}},
        structures={},
        critter_path=[HexCoord(0, 0), HexCoord(1, 0)],
    )


@pytest.mark.asyncio
async def test_new_critters_carry_ruler_and_owner():
    battle = _battle()
    path = [HexCoord(0, 0), HexCoord(1, 0)]
    battle.critters[1] = Critter(cid=1, iid="RULER", path=path, is_ruler=True, owner_uid=2)
    battle.critters[2] = Critter(cid=2, iid="X", path=path, owner_uid=2)
    battle.observer_uids = {1}

    sent: list[dict] = []

    async def send_fn(uid: int, msg: dict) -> bool:
        sent.append(msg)
        return True

    await BattleService(items={})._broadcast(battle, send_fn)

    update = next(m for m in sent if m.get("type") == "battle_update")
    by_cid = {c["cid"]: c for c in update["new_critters"]}
    assert by_cid[1]["is_ruler"] is True
    assert by_cid[1]["owner_uid"] == 2
    assert by_cid[2]["is_ruler"] is False
    assert by_cid[2]["owner_uid"] == 2
