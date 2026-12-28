"""Tests for the ruler_reached_gold_steal_ratio empire effect (docs/EFFECTSGUIDE.md).

Every ruler that reaches the castle steals `defender_gold × ratio` gold for its
owner, whether the attack is won or lost.
"""

from types import SimpleNamespace

import pytest

from gameserver.engine.ai_service import AI_UID
from gameserver.network.handlers.battle_task import _compute_and_apply_loot


def _empire(uid: int, gold: float = 0.0, effects: dict | None = None):
    return SimpleNamespace(
        uid=uid,
        resources={"culture": 0.0, "gold": gold, "life": 6.0},
        max_life=10.0,
        knowledge={},
        buildings={},
        artifacts=set(),
        effects=effects or {},
        research_queue=None,
        build_queue=None,
    )


def _svc(empires: dict):
    cfg = SimpleNamespace(
        min_lose_culture=0.02,
        max_lose_culture=0.04,
        ai_culture_steal_modifier=0.33,
        restore_life_after_loss_offset=1.0,
    )
    empire_service = SimpleNamespace(
        get=lambda uid: empires.get(uid),
        get_current_era=lambda emp: "stone",
    )
    return SimpleNamespace(
        game_config=cfg,
        empire_service=empire_service,
        upgrade_provider=SimpleNamespace(items={}, check_requirements=lambda *_: True),
    )


def _battle(defender, attacker_uids, defender_won: bool = False,
            ruler_reached_uids: list[int] | None = None):
    return SimpleNamespace(
        defender=defender,
        attacker_uids=attacker_uids,
        attacker_gains={},
        relic_iids=lambda: [],
        defender_losses={"life": 10.0},
        defender_won=defender_won,
        critters_reached=1,
        ruler_reached_goal=bool(ruler_reached_uids),
        ruler_reached_uids=ruler_reached_uids or [],
    )


E = "ruler_reached_gold_steal_ratio"


@pytest.mark.parametrize("attacker_won", [True, False])
def test_ruler_reached_steals_on_any_result(attacker_won):
    defender = _empire(99, gold=10_000.0)
    attacker = _empire(1, gold=500.0, effects={E: 0.15})
    battle = _battle(defender, [1], defender_won=not attacker_won, ruler_reached_uids=[1])

    loot = _compute_and_apply_loot(battle, _svc({99: defender, 1: attacker}),
                                   attacker_won=attacker_won)

    assert loot["gold"] == 1_500.0
    assert loot["per_attacker"][1]["gold"] == 1_500.0
    assert attacker.resources["gold"] == 2_000.0
    assert defender.resources["gold"] == 8_500.0
    assert battle.defender_losses["gold"] == 1_500.0
    assert battle.attacker_gains[1]["gold"] == 1_500.0


def test_won_attack_without_ruler_steals_no_gold():
    defender = _empire(99, gold=10_000.0)
    attacker = _empire(1, effects={E: 0.15})
    loot = _compute_and_apply_loot(_battle(defender, [1]), _svc({99: defender, 1: attacker}))

    assert "gold" not in loot
    assert defender.resources["gold"] == 10_000.0


def test_every_arriving_ruler_steals():
    defender = _empire(99, gold=10_000.0)
    a1 = _empire(1, effects={E: 0.1})
    a2 = _empire(2, effects={E: 0.2})
    battle = _battle(defender, [1, 2], ruler_reached_uids=[1, 2])

    loot = _compute_and_apply_loot(battle, _svc({99: defender, 1: a1, 2: a2}))

    assert a1.resources["gold"] == 1_000.0
    assert a2.resources["gold"] == 2_000.0
    assert loot["gold"] == 3_000.0
    assert defender.resources["gold"] == 7_000.0


def test_steal_capped_by_remaining_pool():
    defender = _empire(99, gold=100.0)
    a1 = _empire(1, effects={E: 0.9})
    a2 = _empire(2, effects={E: 0.9})
    battle = _battle(defender, [1, 2], ruler_reached_uids=[1, 2])

    _compute_and_apply_loot(battle, _svc({99: defender, 1: a1, 2: a2}))

    assert a1.resources["gold"] == 90.0
    assert a2.resources["gold"] == 10.0
    assert defender.resources["gold"] == 0.0


def test_ai_attacker_never_steals_gold():
    defender = _empire(99, gold=10_000.0)
    loot = _compute_and_apply_loot(_battle(defender, [AI_UID]), _svc({99: defender}))

    assert "gold" not in loot
    assert defender.resources["gold"] == 10_000.0
