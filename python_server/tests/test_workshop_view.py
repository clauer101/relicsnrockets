"""Tests for engine/workshop.py — workshop rows (stats, values, prices, unlocks)."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from gameserver.engine.workshop import MAX_UPGRADE_LEVEL, applicable_stats, workshop_view
from gameserver.loaders.game_config_loader import CritterUpgradeDef, StructureUpgradeDef
from gameserver.models.empire import Empire
from gameserver.models.items import ItemDetails, ItemType

GC = MagicMock(
    structure_upgrades=StructureUpgradeDef(damage=10.0, range=5.0, reload=25.0, effect_duration=10.0, effect_value=10.0),
    critter_upgrades=CritterUpgradeDef(health=5.0, speed=4.0, armour=3.0),
)


def _tower(iid: str, effects: dict[str, float] | None = None, reqs: list[str] | None = None) -> ItemDetails:
    return ItemDetails(iid=iid, name=iid.title(), item_type=ItemType.STRUCTURE, damage=10.0, range=2.0,
                       reload_time_ms=2000.0, effects=effects or {}, requirements=reqs or [])


def _empire(**upgrades: dict[str, int]) -> Empire:
    return Empire(uid=1, name="E", resources={"gold": 100.0}, item_upgrades=dict(upgrades))


def _view(empire: Empire, items: list[ItemDetails], completed: set[str] | None = None, price: float = 50.0):
    return workshop_view(empire, items, completed or set(), GC, lambda iid: price, {})


def test_effect_stats_only_for_matching_effects():
    assert [v.stat for v in applicable_stats(_tower("plain"))] == ["damage", "range", "reload"]
    slow = applicable_stats(_tower("ice", {"slow_duration": 1000, "slow_ratio": 0.5}))
    assert [(v.stat, v.label) for v in slow][3:] == [("effect_duration", "Slow Duration"), ("effect_value", "Slow Effect")]
    splash = applicable_stats(_tower("cannon", {"splash_radius": 1.0, "burn_dps": 2}))
    assert splash[-1].label == "Splash Radius"


def test_values_and_next_values_follow_the_battle_formulas():
    view = _view(_empire(ice={"damage": 2, "reload": 1, "effect_value": 1}),
                 [_tower("ice", {"slow_duration": 1000, "slow_ratio": 0.5})])
    stats = {s["stat"]: s for s in view["structures"][0]["stats"]}
    assert stats["damage"]["value"] == pytest.approx(12.0)
    assert stats["damage"]["next_value"] == pytest.approx(13.0)
    assert stats["reload"]["value"] == pytest.approx(1.6)  # 2 s / 1.25
    assert stats["reload"]["next_value"] == pytest.approx(2.0 / 1.5, abs=1e-4)
    assert stats["effect_value"]["value"] == pytest.approx(0.45)  # slow_ratio shrinks (stronger)
    assert stats["effect_value"]["next_value"] == pytest.approx(0.4)
    assert view["structures"][0]["upgrade_level"] == 4


def test_maxed_stat_has_no_next_value():
    view = _view(_empire(t={"range": MAX_UPGRADE_LEVEL}), [_tower("t")])
    rng = next(s for s in view["structures"][0]["stats"] if s["stat"] == "range")
    assert rng["maxed"] is True and rng["next_value"] is None


def test_critter_rows_unlock_and_boss_exclusion():
    goblin = ItemDetails(iid="goblin", name="Goblin", item_type=ItemType.CRITTER, health=10.0, speed=0.5,
                         armour=0.0, requirements=["barracks"])
    boss = ItemDetails(iid="boss", name="Boss", item_type=ItemType.CRITTER, health=99.0, is_boss=True)
    assert _view(_empire(), [goblin, boss])["critters"] == []  # requirement missing, boss never
    view = _view(_empire(goblin={"health": 2}), [goblin, boss], completed={"barracks"})
    (row,) = view["critters"]
    stats = {s["stat"]: s for s in row["stats"]}
    assert stats["health"]["value"] == pytest.approx(11.0)
    assert stats["armour"]["value"] is None  # no base armour: nothing to show
    assert stats["armour"]["next_value"] is None


def test_price_and_affordability():
    (row,) = _view(_empire(), [_tower("t")], price=150.0)["structures"]
    assert row["price"] == 150.0 and row["can_afford"] is False
    (row,) = _view(_empire(), [_tower("t")], price=80.0)["structures"]
    assert row["can_afford"] is True


def test_newest_first():
    view = _view(_empire(), [_tower("a"), _tower("b")])
    assert [r["iid"] for r in view["structures"]] == ["b", "a"]
