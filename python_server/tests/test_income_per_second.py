"""EmpireService.income_per_second: the rates the summary sends to the client."""

from unittest.mock import MagicMock

import pytest

from gameserver.engine.empire_service import EmpireService
from gameserver.models.empire import Empire


def _service() -> EmpireService:
    return EmpireService(MagicMock(), MagicMock())


def test_life_income_matches_the_tick_and_stops_at_max_life():
    service = _service()
    empire = Empire(uid=1, name="t")
    empire.effects["life_regen_modifier"] = 0.001
    empire.resources["life"] = 1.0

    assert service.income_per_second(empire)["life"] == pytest.approx(0.001)
    service._generate_resources(empire, 100.0)
    assert empire.resources["life"] == pytest.approx(1.1)
    service._generate_resources(empire, 1_000_000.0)
    assert empire.resources["life"] == empire.max_life


def test_no_life_income_without_regeneration():
    assert _service().income_per_second(Empire(uid=1, name="t"))["life"] == 0.0
