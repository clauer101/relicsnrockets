"""Tests for the one-time gold/culture reward paid when entering a new era."""

from unittest.mock import MagicMock

import pytest

from gameserver.engine.empire_service import EmpireService
from gameserver.models.empire import Empire
from gameserver.persistence.state_load import _deserialize_empire
from gameserver.persistence.state_save import _serialize_empire


@pytest.fixture
def service() -> EmpireService:
    return EmpireService(upgrade_provider=MagicMock(), event_bus=MagicMock())


@pytest.fixture
def empire() -> Empire:
    return Empire(uid=1, name="Test")


class TestPayEraEntryReward:
    def test_gold_effect_pays_only_gold(self, service: EmpireService, empire: Empire):
        empire.effects["gold_lump_sum_on_era_entry"] = 300.0
        empire.resources["gold"] = 10.0
        empire.resources["culture"] = 5.0

        service._pay_era_entry_reward(empire, "bronze")

        assert empire.resources["gold"] == pytest.approx(310.0)
        assert empire.resources["culture"] == pytest.approx(5.0)

    def test_culture_effect_pays_only_culture(self, service: EmpireService, empire: Empire):
        empire.effects["culture_lump_sum_on_era_entry"] = 200.0
        empire.resources["gold"] = 10.0
        empire.resources["culture"] = 5.0

        service._pay_era_entry_reward(empire, "bronze")

        assert empire.resources["gold"] == pytest.approx(10.0)
        assert empire.resources["culture"] == pytest.approx(205.0)

    def test_same_era_is_paid_only_once(self, service: EmpireService, empire: Empire):
        empire.effects["gold_lump_sum_on_era_entry"] = 300.0
        empire.resources["gold"] = 0.0

        service._pay_era_entry_reward(empire, "bronze")
        service._pay_era_entry_reward(empire, "bronze")

        assert empire.resources["gold"] == pytest.approx(300.0)
        assert empire.rewarded_eras == ["bronze"]

    def test_each_new_era_is_paid(self, service: EmpireService, empire: Empire):
        empire.effects["gold_lump_sum_on_era_entry"] = 100.0
        empire.resources["gold"] = 0.0

        service._pay_era_entry_reward(empire, "bronze")
        service._pay_era_entry_reward(empire, "iron")

        assert empire.resources["gold"] == pytest.approx(200.0)

    def test_era_recorded_without_effect_so_later_gain_is_not_retroactive(
        self, service: EmpireService, empire: Empire
    ):
        service._pay_era_entry_reward(empire, "bronze")
        empire.effects["gold_lump_sum_on_era_entry"] = 500.0
        empire.resources["gold"] = 0.0

        service._pay_era_entry_reward(empire, "bronze")

        assert empire.resources["gold"] == pytest.approx(0.0)


class TestEraChangeTriggersReward:
    def test_completing_item_that_changes_era_pays_reward(self, service: EmpireService, empire: Empire):
        """A building that unlocks a new era pays the reward, including its own effect."""
        service._knowledge_era_groups = {"stone": ["fire"]}
        service._building_era_groups = {"bronze": ["bronze_hall"]}
        empire.knowledge["fire"] = 0.0  # stone era already reached
        empire.buildings["bronze_hall"] = 0.0  # completing this building enters bronze
        service._upgrades.get_effects.side_effect = lambda iid: (
            {"gold_lump_sum_on_era_entry": 250.0} if iid == "bronze_hall" else {}
        )

        service._apply_effects(empire, "bronze_hall")

        assert "bronze" in empire.rewarded_eras
        assert empire.resources["gold"] == pytest.approx(250.0)
        assert empire.effects.get("gold_lump_sum_on_era_entry", 0.0) == pytest.approx(250.0)

    def test_completing_item_without_era_change_pays_nothing(self, service: EmpireService, empire: Empire):
        service._knowledge_era_groups = {"stone": ["fire"]}
        service._building_era_groups = {}
        service._upgrades.get_effects.return_value = {"gold_lump_sum_on_era_entry": 250.0}
        empire.knowledge["fire"] = 0.0

        service._apply_effects(empire, "fire")

        assert empire.rewarded_eras == []
        assert empire.resources["gold"] == pytest.approx(0.0)


class TestRewardedErasPersistence:
    def test_survives_save_and_load(self, empire: Empire):
        empire.rewarded_eras = ["stone", "bronze"]

        restored = _deserialize_empire(_serialize_empire(empire))

        assert restored.rewarded_eras == ["stone", "bronze"]

    def test_old_save_without_field_loads_empty(self, empire: Empire):
        data = _serialize_empire(empire)
        data.pop("rewarded_eras")

        restored = _deserialize_empire(data)

        assert restored.rewarded_eras == []
