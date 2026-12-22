"""Shared setup for the telemetry tests."""
from __future__ import annotations

from gameserver.engine.attack_service import AttackService
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.telemetry import TelemetryService
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.loaders.game_config_loader import GameConfig
from gameserver.models.army import Army, CritterWave
from gameserver.models.battle import BattleState
from gameserver.models.empire import Empire
from gameserver.models.items import ItemDetails, ItemType
from gameserver.persistence.telemetry_store import TelemetryStore
from gameserver.util.events import EventBus

ITEMS = [
    ItemDetails(iid="TOWER", item_type=ItemType.STRUCTURE, costs={"gold": 100.0}),
    ItemDetails(iid="GRUNT", item_type=ItemType.CRITTER, value=10.0, slots=1.0),
    ItemDetails(iid="BRONZE_K", item_type=ItemType.KNOWLEDGE, effort=10.0),
    ItemDetails(iid="WONDER", item_type=ItemType.BUILDING, effort=1.0),
]


async def make_service(tmp_path, empires: int = 2):
    gc = GameConfig()
    gc.end_criterion = "WONDER"
    upgrades = UpgradeProvider()
    upgrades.load(ITEMS)
    bus = EventBus()
    empire_service = EmpireService(
        upgrades, bus, gc, knowledge_era_groups={"bronze": ["BRONZE_K"]})
    for uid in range(1, empires + 1):
        empire_service.register(Empire(uid=uid, name=f"E{uid}"))
    service = TelemetryService(
        TelemetryStore(str(tmp_path / "telemetry.db")), gc, empire_service,
        AttackService(bus, gc, empire_service),
    )
    await service.start()
    return service, empire_service, gc


def make_battle(
    empire_service, *, bid: int = 1, attackers: tuple[int, ...] = (2,), defender: int = 1,
    won: bool = True, reached: int = 0, spawned: int = 10, killed: int = 10,
    critters: float = 5,
) -> BattleState:
    armies = {
        i: Army(aid=i, uid=uid, waves=[CritterWave(wave_id=i, iid="GRUNT", slots=critters)])
        for i, uid in enumerate(attackers, start=1)
    }
    return BattleState(
        bid=bid, defender=empire_service.get(defender), attacker_uids=list(attackers),
        armies=armies, defender_won=won, critters_reached=reached,
        critters_spawned=spawned, critters_killed=killed, elapsed_ms=30_000,
    )
