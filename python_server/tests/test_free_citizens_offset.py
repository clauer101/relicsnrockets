"""Tests for free_citizens_offset: the citizen price is based on (count - N) citizens."""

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
    return Empire(uid=1, name="Test")


class TestFreeCitizensPrice:
    def test_without_effect_price_is_unchanged(self, service: EmpireService, empire: Empire):
        assert service.citizen_price_for(empire, 5) == pytest.approx(service._citizen_price(5))

    def test_n_free_citizens_shift_the_price_index(self, service: EmpireService, empire: Empire):
        """With N = 2, the 5th citizen costs what the 3rd would."""
        empire.effects[fx.FREE_CITIZENS_OFFSET] = 2.0

        assert service.citizen_price_for(empire, 5) == pytest.approx(service._citizen_price(3))

    def test_price_never_goes_below_first_citizen(self, service: EmpireService, empire: Empire):
        empire.effects[fx.FREE_CITIZENS_OFFSET] = 10.0

        assert service.citizen_price_for(empire, 3) == pytest.approx(service._citizen_price(1))

    def test_combines_with_citizen_cost_modifier(self, service: EmpireService, empire: Empire):
        empire.effects[fx.FREE_CITIZENS_OFFSET] = 2.0
        empire.effects[fx.CITIZEN_COST_MODIFIER] = 0.5

        assert service.citizen_price_for(empire, 5) == pytest.approx(service._citizen_price(3) * 0.5)

    def test_upgrade_citizen_charges_reduced_price(self, service: EmpireService, empire: Empire):
        """Four citizens owned, N = 2: the fifth costs the price of the third."""
        empire.citizens = {"artist": 2, "merchant": 1, "scientist": 1}
        empire.effects[fx.FREE_CITIZENS_OFFSET] = 2.0
        reduced = service._citizen_price(3)
        assert reduced < service._citizen_price(5)  # the full price would not be affordable
        empire.resources["culture"] = reduced

        error = service.upgrade_citizen(empire)

        assert error is None
        assert sum(empire.citizens.values()) == 5

    def test_income_is_not_affected(self, service: EmpireService, empire: Empire):
        """free_citizens_offset only changes the price, not the income formulas."""
        empire.citizens = {"merchant": 4, "artist": 0, "scientist": 0}
        empire.effects[fx.FREE_CITIZENS_OFFSET] = 2.0
        empire.resources["gold"] = 0.0

        service._generate_resources(empire, dt=1.0)

        citizen_effect = service.effective_citizen_effect(empire)
        assert empire.resources["gold"] == pytest.approx(service._base_gold * (1 + 4 * citizen_effect), rel=1e-6)
        assert empire.citizens["merchant"] == 4
