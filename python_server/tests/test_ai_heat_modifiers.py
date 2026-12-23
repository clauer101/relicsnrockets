"""The AI heat moves every mean of the army generator, not only the slots."""

import pytest

from gameserver.engine.ai_heat import modifiers_for_heat
from gameserver.loaders.game_config_loader import GameConfig
from gameserver.util.army_generator import generate_army

HEAT_CFG = {
    "min": -7, "max": 18, "slot_factor": 0.1, "waves_share": 0.4,
    "next_era_per_heat": 0.05, "previous_era_per_heat": 0.05,
}


class _Config:
    ai_heat = HEAT_CFG


def test_no_heat_changes_nothing():
    assert modifiers_for_heat(0, _Config()) == {
        "waves_scale": 1.0, "slot_scale": 1.0, "next_era_offset": 0.0, "previous_era_offset": 0.0}


def test_army_size_follows_slot_factor_whatever_the_share():
    for share in (0.0, 0.4, 1.0):
        cfg = _Config()
        cfg.ai_heat = {**HEAT_CFG, "waves_share": share}
        for heat in (-7, 5, 18):
            mods = modifiers_for_heat(heat, cfg)
            assert mods["waves_scale"] * mods["slot_scale"] == pytest.approx(1 + 0.1 * heat)


def test_heat_adds_next_era_and_removes_previous_era_waves():
    hot = modifiers_for_heat(10, _Config())
    assert hot["next_era_offset"] == pytest.approx(0.5)
    assert hot["previous_era_offset"] == pytest.approx(-0.5)
    cold = modifiers_for_heat(-4, _Config())
    assert cold["next_era_offset"] == pytest.approx(-0.2)
    assert cold["previous_era_offset"] == pytest.approx(0.2)


def test_heat_is_clamped_to_its_range():
    assert modifiers_for_heat(100, _Config()) == modifiers_for_heat(18, _Config())
    assert modifiers_for_heat(-100, _Config()) == modifiers_for_heat(-7, _Config())


def test_game_config_default_has_all_heat_keys():
    assert {"waves_share", "next_era_per_heat", "previous_era_per_heat"} <= set(GameConfig().ai_heat)


GROUPS = {"stone": ["SLAVE", "WOLF"], "neolithic": ["WARRIOR"]}
SLOTS = {"SLAVE": 1, "WOLF": 1, "WARRIOR": 1}
CFG = {"stone": {"waves_mean": 10, "waves_var": 4, "slots_mean": 20, "slots_var": 9,
                 "previous_era_mean": 0, "previous_era_var": 0,
                 "next_era_mean": 2, "next_era_var": 1}}


def _mean_over_seeds(**kwargs):
    counts, next_counts = [], []
    for seed in range(600):
        waves = generate_army("stone", CFG, GROUPS, SLOTS, seed=seed, **kwargs)["waves"]
        counts.append(len(waves))
        next_counts.append(sum(1 for w in waves if w["critter"] == "WARRIOR"))
    return sum(counts) / len(counts), sum(next_counts) / len(next_counts)


def test_waves_scale_moves_the_wave_count_mean():
    base, _ = _mean_over_seeds()
    scaled, _ = _mean_over_seeds(waves_scale=1.5)
    assert scaled == pytest.approx(base * 1.5, rel=0.05)


def test_next_era_offset_moves_the_next_era_mean():
    _, base = _mean_over_seeds()
    _, shifted = _mean_over_seeds(next_era_offset=1.0)
    assert shifted == pytest.approx(base + 1.0, abs=0.2)


def test_previous_era_offset_cannot_go_below_zero_waves():
    _, nxt = _mean_over_seeds(previous_era_offset=-5.0, next_era_offset=-5.0)
    assert nxt == 0
