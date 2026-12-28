"""Tests for engine/ai_service.py and engine/ai_heat.py."""

import random
from unittest.mock import MagicMock

import pytest

from gameserver.engine import ai_heat
from gameserver.engine.ai_service import AI_UID, AIService
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.loaders.game_config_loader import GameConfig
from gameserver.models.empire import Empire


# ── Helpers ──────────────────────────────────────────────────────────────────


def _make_upgrade_provider():
    """Load real items so critter pools are populated."""
    from pathlib import Path
    from gameserver.loaders.item_loader import load_items

    config = Path(__file__).resolve().parent.parent / "config"
    items = load_items(config)
    up = UpgradeProvider()
    up.load(items)
    return up


def _make_empire(**kw) -> Empire:
    defaults = dict(uid=1, name="Test")
    defaults.update(kw)
    e = Empire(**defaults)
    e.resources = {"gold": 5000.0, "culture": 1000.0}
    return e


# ── AI heat ──────────────────────────────────────────────────────────────────


def _battle(defender, *, won=True, life_lost=0.0, attackers=(AI_UID,)):
    battle = MagicMock()
    battle.defender = defender
    battle.defender_won = won
    battle.defender_losses = {"life": life_lost} if life_lost else {}
    battle.attacker_uids = list(attackers)
    battle.relic_iids.return_value = []
    return battle


class TestHeat:
    @pytest.fixture
    def ai(self):
        return AIService(_make_upgrade_provider(), game_config=GameConfig())

    @pytest.mark.parametrize("won,life_lost,expected", [
        (True, 0.0, 1),
        (True, 2.0, 0),
        (False, 10.0, -3),
    ])
    def test_steps(self, ai, won, life_lost, expected):
        empire = _make_empire()
        assert ai.on_battle_result(_battle(empire, won=won, life_lost=life_lost)) == (0, expected)
        assert empire.ai_heat == expected

    def test_clamped(self, ai):
        empire = _make_empire()
        for _ in range(30):
            ai.on_battle_result(_battle(empire))
        assert empire.ai_heat == 10
        for _ in range(30):
            ai.on_battle_result(_battle(empire, won=False))
        assert empire.ai_heat == -5

    def test_battle_with_human_attacker_does_not_count(self, ai):
        empire = _make_empire()
        assert ai.on_battle_result(_battle(empire, attackers=(AI_UID, 7))) is None
        assert empire.ai_heat == 0

    @pytest.mark.parametrize("heat,expected", [(9, 4), (-5, -2)])
    def test_new_era_halves_heat_once(self, heat, expected):
        config = GameConfig()
        empire = _make_empire(ai_heat=heat, ai_heat_era="stone")
        ai_heat.sync_era(empire, "neolithic", config)
        ai_heat.sync_era(empire, "neolithic", config)
        assert empire.ai_heat == expected

    def test_first_sync_keeps_heat(self):
        empire = _make_empire(ai_heat=4)
        ai_heat.sync_era(empire, "iron", GameConfig())
        assert (empire.ai_heat, empire.ai_heat_era) == (4, "iron")


# ── Item triggers ────────────────────────────────────────────────────────────


class TestItemTrigger:
    def _trigger(self, iid, monkeypatch):
        from gameserver.engine import global_state
        monkeypatch.setattr(global_state, "is_season_reset_triggered", lambda: False)
        ai = AIService(_make_upgrade_provider(), game_config=GameConfig())
        es = MagicMock()
        es.get.return_value = _make_empire()
        es.get_current_era.return_value = "stone"
        ats = MagicMock()
        ai.on_item_completed(1, iid, es, ats)
        return ats

    def test_base_camp_never_attacks(self, monkeypatch):
        self._trigger("BASE_CAMP", monkeypatch).start_ai_attack.assert_not_called()

    def test_other_item_attacks(self, monkeypatch):
        assert self._trigger("FIRE_PLACE", monkeypatch).start_ai_attack.called


def _stone_service():
    service = MagicMock()
    service.get_current_era.return_value = "stone"
    return service


# ── _build_army ──────────────────────────────────────────────────────────────


class TestBuildArmy:
    def test_generates_army_with_waves(self):
        up = _make_upgrade_provider()
        ai = AIService(up, game_config=GameConfig())
        empire = _make_empire()

        result = ai._build_army(empire, _stone_service())
        assert result is not None
        army, travel_s = result
        # Wave count comes from game.yaml ai_generator (drawn from a mean/variance distribution)
        assert len(army.waves) >= 1
        assert all(w.slots >= 1 for w in army.waves)
        assert travel_s > 0

    def test_army_uses_era_critters(self):
        """Army should only use critters from critters.yaml (valid IIDs)."""
        up = _make_upgrade_provider()
        ai = AIService(up, game_config=GameConfig())
        empire = _make_empire()  # default era = stone

        result = ai._build_army(empire, _stone_service())
        assert result is not None
        army, _ = result
        assert len(army.waves) >= 1
        # All critter IIDs must be uppercase strings (valid YAML keys)
        for w in army.waves:
            assert w.iid == w.iid.upper(), f"Critter IID should be uppercase: {w.iid}"
            assert len(w.iid) > 0


# ── get_difficulty_tier ──────────────────────────────────────────────────────


class TestDifficultyTier:
    def test_tiers(self):
        ai = AIService(_make_upgrade_provider())
        assert ai.get_difficulty_tier(100) == "easy"
        assert ai.get_difficulty_tier(1000) == "medium"
        assert ai.get_difficulty_tier(10_000) == "hard"
        assert ai.get_difficulty_tier(50_000) == "elite"

    def test_boundaries(self):
        ai = AIService(_make_upgrade_provider())
        assert ai.get_difficulty_tier(499) == "easy"
        assert ai.get_difficulty_tier(500) == "medium"
        assert ai.get_difficulty_tier(4999) == "medium"
        assert ai.get_difficulty_tier(5000) == "hard"
        assert ai.get_difficulty_tier(29999) == "hard"
        assert ai.get_difficulty_tier(30000) == "elite"


# ── _attack_player (generated attack) ────────────────────────────────────────


class TestAttackPlayer:
    def test_sends_army_to_defender(self):
        ai = AIService(_make_upgrade_provider(), game_config=GameConfig())
        es = _stone_service()
        es.next_army_id.return_value = 42
        es.get.return_value = None  # AI empire not yet registered
        ats = MagicMock()

        ai._attack_player(1, _make_empire(), es, ats)

        ats.start_ai_attack.assert_called_once()
        assert ats.start_ai_attack.call_args.kwargs["defender_uid"] == 1


class TestTravelTime:
    """Every AI army draws its own travel time from ``ai_travel_time``."""

    @pytest.fixture
    def ai(self):
        config = GameConfig(
            chance_triggered_one_army=0,
            chance_triggered_two_armies=0,
            chance_triggered_three_armies=1,
            chance_triggered_four_armies=0,
        )
        return AIService(_make_upgrade_provider(), game_config=config)

    @pytest.fixture(autouse=True)
    def _season_running(self, monkeypatch):
        from gameserver.engine import global_state
        monkeypatch.setattr(global_state, "is_season_reset_triggered", lambda: False)

    def _services(self, era="stone"):
        es = _stone_service()
        es.get_current_era.return_value = era
        es.next_army_id.return_value = 42
        es.get.side_effect = lambda uid: _make_empire() if uid == 1 else None
        return es, MagicMock()

    def _sent_times(self, ats):
        return [c.kwargs["travel_seconds"] for c in ats.start_ai_attack.call_args_list]

    @pytest.mark.parametrize("era,low,high", [
        ("stone", 240, 360),
        ("neolithic", 480, 600),
        ("bronze", 1200, 2400),
        ("iron", 1800, 2700),
        ("medieval", 2400, 3300),
        ("renaissance", 3000, 4200),
        ("industrial", 3900, 5100),
        ("modern", 4800, 6000),
        ("future", 7200, 9000),
    ])
    def test_draws_from_the_range_of_the_era(self, ai, monkeypatch, era, low, high):
        es, _ = self._services(era)
        bounds = []
        monkeypatch.setattr(random, "uniform", lambda a, b: bounds.append((a, b)) or b)

        assert ai._ai_travel_seconds(_make_empire(), es) == high
        assert bounds == [(low, high)]

    def test_draws_vary(self, ai):
        es, _ = self._services("future")
        random.seed(1)
        times = [ai._ai_travel_seconds(_make_empire(), es) for _ in range(50)]

        assert all(7200 <= t <= 9000 for t in times)
        assert len(set(times)) == len(times)

    def test_each_triggered_army_draws_its_own_time(self, ai, monkeypatch):
        es, ats = self._services()
        draws = iter([250.0, 300.0, 350.0])
        monkeypatch.setattr(ai, "_ai_travel_seconds", lambda *_: next(draws))

        ai.on_item_completed(1, "FIRE_PLACE", es, ats)

        assert self._sent_times(ats) == [250.0, 300.0, 350.0]

    def test_triggered_armies_stay_inside_the_era_range(self, ai):
        es, ats = self._services("bronze")
        random.seed(1)

        ai.on_item_completed(1, "FIRE_PLACE", es, ats)

        times = self._sent_times(ats)
        assert len(times) == 3
        assert len(set(times)) == 3
        assert all(1200 <= t <= 2400 for t in times)

    def test_explicit_time_overrides_the_draw(self, ai):
        es, ats = self._services()

        ai._attack_player(1, _make_empire(), es, ats, travel_seconds=12.0)

        assert self._sent_times(ats) == [12.0]


# ── Season-frozen guard ──────────────────────────────────────────────────────


class TestSeasonFrozenGuard:
    """No AI-triggered random armies (item-completion or barbarian) while the
    game is frozen for a season transition — the world is meant to hold still
    during the rally-end freeze / winner banner, not keep sending attacks."""

    def _make_services(self):
        empire_service = MagicMock()
        empire_service.next_army_id.return_value = 42
        empire_service.get.return_value = None
        empire_service.get_current_era.return_value = "stone"

        attack = MagicMock()
        attack.attack_id = 1
        attack_service = MagicMock()
        attack_service.start_ai_attack.return_value = attack

        return empire_service, attack_service

    def test_on_item_completed_suppressed_while_frozen(self, monkeypatch):
        from gameserver.engine import global_state
        monkeypatch.setattr(global_state, "is_season_reset_triggered", lambda: True)

        ai = AIService(_make_upgrade_provider(), game_config=GameConfig())
        empire = _make_empire()
        es, ats = self._make_services()
        es.get.return_value = empire

        ai.on_item_completed(1, "FIRE_PLACE", es, ats)

        ats.start_ai_attack.assert_not_called()

    def test_tick_barbarians_suppressed_while_frozen(self, monkeypatch):
        from gameserver.engine import global_state
        monkeypatch.setattr(global_state, "is_season_reset_triggered", lambda: True)
        monkeypatch.setattr(random, "random", lambda: 0.0)  # would always trigger

        gc = GameConfig(barbarians_aggressiveness={"modern": 1.0})
        ai = AIService(_make_upgrade_provider(), game_config=gc)
        empire = _make_empire()
        es, ats = self._make_services()
        es.all_empires = {1: empire}
        es.get_current_era.return_value = "modern"  # highest aggressiveness

        ai.tick_barbarians(999999.0, es, ats)

        ats.start_ai_attack.assert_not_called()

    def test_tick_barbarians_dispatches_when_not_frozen(self, monkeypatch):
        from gameserver.engine import global_state
        monkeypatch.setattr(global_state, "is_season_reset_triggered", lambda: False)
        monkeypatch.setattr(random, "random", lambda: 0.0)  # always trigger

        gc = GameConfig(barbarians_aggressiveness={"modern": 1.0})
        ai = AIService(_make_upgrade_provider(), game_config=gc)
        empire = _make_empire()
        es, ats = self._make_services()
        es.all_empires = {1: empire}
        es.get_current_era.return_value = "modern"

        ai.tick_barbarians(999999.0, es, ats)

        ats.start_ai_attack.assert_called_once()
