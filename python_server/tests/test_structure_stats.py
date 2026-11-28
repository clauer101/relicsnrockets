"""Effective tower stats (upgrades) and sell refund — engine/structure_stats.py."""

from unittest.mock import MagicMock

import pytest

from gameserver.engine.structure_stats import (
    effective_structure_stats,
    sell_refund_rate,
    upgrade_multipliers,
    upgraded_effects,
)
from gameserver.loaders.game_config_loader import StructureUpgradeDef
from gameserver.models.items import ItemDetails, ItemType

SU = StructureUpgradeDef(damage=5.0, range=5.0, reload=5.0, effect_duration=5.0, effect_value=5.0)


def _tower(**kw) -> ItemDetails:
    defaults = dict(iid="FIRE_TOWER", item_type=ItemType.STRUCTURE, damage=10.0, range=2.0, reload_time_ms=2000.0)
    return ItemDetails(**{**defaults, **kw})


def test_no_upgrades_means_identity():
    m = upgrade_multipliers(SU, {})
    assert (m.damage, m.range, m.reload, m.effect_duration, m.effect_value) == (1.0, 1.0, 1.0, 1.0, 1.0)
    assert not m.affects_effects


def test_no_upgrade_def_means_identity():
    assert upgrade_multipliers(None, {"damage": 5}).damage == 1.0


def test_levels_scale_linearly_per_percent():
    m = upgrade_multipliers(SU, {"damage": 2, "range": 4, "reload": 1})
    assert m.damage == pytest.approx(1.10)
    assert m.range == pytest.approx(1.20)
    assert m.reload == pytest.approx(1.05)


def test_effect_upgrades_strengthen_effects():
    m = upgrade_multipliers(SU, {"effect_duration": 2, "effect_value": 2})
    eff = upgraded_effects({"burn_duration": 1000, "burn_dps": 4, "slow_ratio": 0.5, "splash_radius": 1.0, "x": 7}, m)
    assert eff["burn_duration"] == pytest.approx(1100)
    assert eff["burn_dps"] == pytest.approx(4.4)
    assert eff["slow_ratio"] == pytest.approx(0.45)  # lower retained speed = stronger slow
    assert eff["splash_radius"] == pytest.approx(1.1)
    assert eff["x"] == 7


def test_upgraded_effects_does_not_mutate_input():
    src = {"burn_dps": 4.0}
    upgraded_effects(src, upgrade_multipliers(SU, {"effect_value": 3}))
    assert src == {"burn_dps": 4.0}


def test_effective_stats_apply_all_upgrades():
    stats = effective_structure_stats(_tower(effects={"burn_dps": 2.0}), {"damage": 2, "range": 2, "reload": 2, "effect_value": 1}, SU)
    assert stats["damage"] == pytest.approx(11.0)
    assert stats["range"] == pytest.approx(2.2)
    assert stats["reload_time_ms"] == pytest.approx(2000.0 / 1.1)
    assert stats["effects"]["burn_dps"] == pytest.approx(2.1)
    assert stats["upgrade_level"] == 7


def test_sell_refund_rate_adds_empire_modifier():
    gc = MagicMock(tower_sell_refund=0.3)
    empire = MagicMock()
    empire.get_effect.return_value = 0.1
    assert sell_refund_rate(gc, empire) == pytest.approx(0.4)
    empire.get_effect.assert_called_once_with("tower_sell_refund_modifier", 0.0)
