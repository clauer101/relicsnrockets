"""Ruler skill-up rules — single source for what a ruler may learn next.

The skill-up endpoint validates against `skill_up_state()`, and the empire
summary exposes the result per skill, so clients show buttons without
re-deriving the rules (frontend data principle).

Skills: q / w / e go to level 5 (level 5 needs ruler level 9); r has three
levels, unlocked at ruler levels 6, 11 and 16. Every skill level costs one
point; a ruler has as many points as its level.
"""

from __future__ import annotations

from dataclasses import dataclass

SKILLS = ("q", "w", "e", "r")
QWE_MAX_LEVEL = 5
QWE_FINAL_LEVEL_REQUIRES = 9
R_UNLOCK_LEVELS = (6, 11, 16)
MAX_RULER_LEVEL = 18


@dataclass(frozen=True)
class SkillUpState:
    """Whether the next level of a skill can be bought.

    can:   buy it now
    muted: a point is free but the ruler level is too low (show a locked button)
    hint:  why it is muted
    error: message for a rejected purchase (empty when `can`)
    """

    can: bool = False
    muted: bool = False
    hint: str = ""
    error: str = ""


def skill_max_level(skill: str) -> int:
    return len(R_UNLOCK_LEVELS) if skill == "r" else QWE_MAX_LEVEL


def free_points(level: int, levels: dict[str, int]) -> int:
    """Unspent skill points of a ruler."""
    return max(0, level - sum(levels.get(s, 0) for s in SKILLS))


def skill_up_state(level: int, levels: dict[str, int], skill: str) -> SkillUpState:
    """State of the next level of `skill` for a ruler of `level` with learned `levels`."""
    if skill not in SKILLS:
        return SkillUpState(error="Invalid skill")
    current = levels.get(skill, 0)
    if current >= skill_max_level(skill):
        return SkillUpState(error="Skill already at maximum level")
    if free_points(level, levels) <= 0:
        return SkillUpState(error="No skill points available")
    if skill == "r":
        needed = R_UNLOCK_LEVELS[current]
        if level < needed:
            return SkillUpState(muted=True, hint=f"Requires ruler level {needed}",
                                error=f"Ruler level {needed} required")
    elif current + 1 == QWE_MAX_LEVEL and level < QWE_FINAL_LEVEL_REQUIRES:
        return SkillUpState(muted=True, hint=f"Requires ruler level {QWE_FINAL_LEVEL_REQUIRES}",
                            error=f"Ruler level {QWE_FINAL_LEVEL_REQUIRES} required for skill level {QWE_MAX_LEVEL}")
    return SkillUpState(can=True)
