"""Tests for engine/ruler_skills.py — what a ruler may learn next."""

from __future__ import annotations

from unittest.mock import MagicMock

from gameserver.engine.ruler_skills import free_points, skill_max_level, skill_up_state
from gameserver.models.empire import Empire, Ruler
from gameserver.network.handlers.auth import _ruler_skill_info


def _levels(q=0, w=0, e=0, r=0):
    return {"q": q, "w": w, "e": e, "r": r}


def test_free_points_are_level_minus_spent():
    assert free_points(5, _levels(q=2, w=1)) == 2
    assert free_points(1, _levels(q=3)) == 0  # never negative


def test_no_points_means_no_state_to_show():
    st = skill_up_state(2, _levels(q=1, w=1), "q")
    assert (st.can, st.muted) == (False, False)
    assert st.error == "No skill points available"


def test_qwe_level_5_needs_ruler_level_9():
    st = skill_up_state(8, _levels(q=4), "q")
    assert st.muted and not st.can
    assert st.hint == "Requires ruler level 9"
    assert skill_up_state(9, _levels(q=4), "q").can is True


def test_qwe_stops_at_level_5():
    st = skill_up_state(18, _levels(w=5), "w")
    assert not st.can and not st.muted
    assert st.error == "Skill already at maximum level"
    assert skill_max_level("w") == 5 and skill_max_level("r") == 3


def test_r_unlocks_at_levels_6_11_16():
    assert skill_up_state(5, _levels(), "r").hint == "Requires ruler level 6"
    assert skill_up_state(6, _levels(), "r").can is True
    assert skill_up_state(10, _levels(r=1), "r").hint == "Requires ruler level 11"
    assert skill_up_state(16, _levels(q=5, w=5, e=0, r=2), "r").can is True
    assert skill_up_state(18, _levels(r=3), "r").error == "Skill already at maximum level"


def test_invalid_skill():
    assert skill_up_state(5, _levels(), "x").error == "Invalid skill"


def test_summary_info_per_skill_and_change_lock():
    svc = MagicMock()
    svc.empire_service.ruler_level_from_xp.return_value = 6
    svc.empire_service.ruler_xp_for_level.side_effect = lambda lvl: 100.0 * lvl  # levels 2..6 = 2000 XP
    empire = Empire(uid=1, name="E")
    empire.ruler = Ruler(type="MAJA", name="Maja", q=1, xp=2350.0)
    info = _ruler_skill_info(empire, svc)
    assert (info["level_xp_start"], info["next_level_xp"], info["xp_target"]) == (2000.0, 700.0, 2700.0)
    assert info["level_progress"] == 0.5
    assert info["free_points"] == 5
    assert info["skill_up"]["r"] == {"can": True, "muted": False, "hint": "", "max_level": 3}
    assert info["can_change"] is True and info["at_max_level"] is False
    empire.ruler.r = 1
    assert _ruler_skill_info(empire, svc)["can_change"] is False


def test_summary_info_without_ruler_has_no_free_points():
    """No ruler chosen: no unspent point, so clients show no level-up marker."""
    svc = MagicMock()
    svc.empire_service.ruler_level_from_xp.return_value = 1
    svc.empire_service.ruler_xp_for_level.return_value = 100.0
    assert _ruler_skill_info(Empire(uid=1, name="E"), svc)["free_points"] == 0
