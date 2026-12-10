"""Tests for culture_interest: %/hour interest on the current culture balance."""

from unittest.mock import MagicMock

import pytest

from gameserver.engine.empire_service import EmpireService
from gameserver.models.empire import Empire
from gameserver.util import effects as fx


@pytest.fixture
def service() -> EmpireService:
    return EmpireService(upgrade_provider=MagicMock(), event_bus=MagicMock())


@pytest.fixture
def empire() -> Empire:
    e = Empire(uid=1, name="Test")
    e.citizens = {"merchant": 0, "artist": 0, "scientist": 0}
    return e


class TestCultureInterest:
    def test_interest_scales_with_current_culture(self, service: EmpireService, empire: Empire):
        """culture_interest adds current_culture × rate / 3600 per second."""
        empire.resources["culture"] = 1000.0
        empire.effects[fx.CULTURE_INTEREST] = 0.1  # 10%/hour

        service._generate_resources(empire, dt=1.0)

        expected = 1000.0 + (service._base_culture + 1000.0 * 0.1 / 3600.0) * 1.0
        assert empire.resources["culture"] == pytest.approx(expected, rel=1e-5)

    def test_zero_culture_yields_no_interest(self, service: EmpireService, empire: Empire):
        empire.resources["culture"] = 0.0
        empire.effects[fx.CULTURE_INTEREST] = 0.5

        service._generate_resources(empire, dt=1.0)

        assert empire.resources["culture"] == pytest.approx(service._base_culture, rel=1e-5)

    def test_without_effect_culture_income_is_unchanged(self, service: EmpireService, empire: Empire):
        empire.resources["culture"] = 5000.0

        service._generate_resources(empire, dt=1.0)

        assert empire.resources["culture"] == pytest.approx(5000.0 + service._base_culture, rel=1e-5)

    def test_does_not_touch_gold(self, service: EmpireService, empire: Empire):
        """culture_interest must not leak into gold income."""
        empire.resources["gold"] = 1000.0
        empire.resources["culture"] = 1000.0
        empire.effects[fx.CULTURE_INTEREST] = 0.5

        service._generate_resources(empire, dt=1.0)

        assert empire.resources["gold"] == pytest.approx(1000.0 + service._base_gold, rel=1e-5)
