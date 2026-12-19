"""build_upcoming_waves: the wave queue shown on the defender's timeline."""

from gameserver.engine.battle_service import BattleService
from gameserver.models.army import Army, CritterWave
from gameserver.models.items import ItemDetails, ItemType


def _service() -> BattleService:
    soldier = ItemDetails(
        iid="SOLDIER", name="Soldier", item_type=ItemType.CRITTER,
        slots=1, animation="assets/sprites/critters/soldier",
    )
    return BattleService(items={"SOLDIER": soldier})


def _army(aid: int, *etas: int) -> Army:
    waves = [CritterWave(wave_id=i, iid="SOLDIER", slots=3, next_critter_ms=eta) for i, eta in enumerate(etas, 1)]
    return Army(aid=aid, uid=7, name=f"Army {aid}", waves=waves)


def test_merges_all_armies_sorted_by_eta():
    upcoming = _service().build_upcoming_waves({11: _army(1, 0, 30000), 12: _army(2, 15000)})

    assert [(w["attack_id"], w["wave_index"], w["eta_ms"]) for w in upcoming] == [
        (11, 1, 0), (12, 1, 15000), (11, 2, 30000),
    ]
    assert upcoming[1]["army_name"] == "Army 2"
    assert upcoming[1]["critter_count"] == 3
    assert upcoming[1]["animation"] == "assets/sprites/critters/soldier"


def test_started_wave_is_gone():
    army = _army(1, 0, 15000)
    army.waves[0].num_critters_spawned = 1

    upcoming = _service().build_upcoming_waves({11: army})

    assert [w["wave_index"] for w in upcoming] == [2]
