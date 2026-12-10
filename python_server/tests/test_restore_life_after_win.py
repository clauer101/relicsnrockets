"""Tests for restore_life_after_win_offset and the life restore step after a battle."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from gameserver.models.empire import Empire
from gameserver.network.handlers.battle_task import _apply_life_restore
from gameserver.util import effects as fx


def _svc(loss_base: float = 1.0):
    return SimpleNamespace(game_config=SimpleNamespace(restore_life_after_loss_offset=loss_base))


def _battle(defender: Empire, defender_won):
    battle = MagicMock()
    battle.defender = defender
    battle.defender_won = defender_won
    return battle


@pytest.fixture
def defender() -> Empire:
    e = Empire(uid=2, name="Defender")
    e.max_life = 10.0
    e.resources["life"] = 2.0
    return e


class TestRestoreAfterWin:
    def test_win_offset_restores_life_on_successful_defense(self, defender: Empire):
        defender.effects[fx.RESTORE_LIFE_AFTER_WIN_OFFSET] = 3.0

        restored = _apply_life_restore(_battle(defender, True), _svc())

        assert restored == pytest.approx(3.0)
        assert defender.resources["life"] == pytest.approx(5.0)

    def test_no_win_offset_means_no_restore_on_win(self, defender: Empire):
        """The game.yaml base restore is for defeats only."""
        restored = _apply_life_restore(_battle(defender, True), _svc())

        assert restored == 0.0
        assert defender.resources["life"] == pytest.approx(2.0)

    def test_win_offset_does_not_apply_after_defeat(self, defender: Empire):
        defender.effects[fx.RESTORE_LIFE_AFTER_WIN_OFFSET] = 3.0

        restored = _apply_life_restore(_battle(defender, False), _svc(loss_base=1.0))

        assert restored == pytest.approx(1.0)  # base only, no win offset
        assert defender.resources["life"] == pytest.approx(3.0)

    def test_loss_base_and_loss_offset_still_stack_after_defeat(self, defender: Empire):
        defender.effects[fx.RESTORE_LIFE_AFTER_LOSS_OFFSET] = 2.0

        restored = _apply_life_restore(_battle(defender, False), _svc(loss_base=1.0))

        assert restored == pytest.approx(3.0)

    def test_restore_is_capped_at_max_life(self, defender: Empire):
        defender.resources["life"] = 9.0
        defender.effects[fx.RESTORE_LIFE_AFTER_WIN_OFFSET] = 5.0

        restored = _apply_life_restore(_battle(defender, True), _svc())

        assert restored == pytest.approx(1.0)
        assert defender.resources["life"] == pytest.approx(10.0)

    def test_undecided_battle_restores_nothing(self, defender: Empire):
        defender.effects[fx.RESTORE_LIFE_AFTER_WIN_OFFSET] = 3.0

        assert _apply_life_restore(_battle(defender, None), _svc()) == 0.0
