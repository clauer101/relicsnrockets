"""AI heat — persistent per-player difficulty of AI armies.

A clean defense raises the heat, a lost one lowers it. The heat scales the slot
capacity of every generated AI army. Values come from ``ai_heat`` in game.yaml.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from gameserver.loaders.game_config_loader import GameConfig
    from gameserver.models.empire import Empire


def _clamp(value: int, config: "GameConfig") -> int:
    return max(int(config.ai_heat["min"]), min(int(config.ai_heat["max"]), value))


def sync_era(empire: "Empire", era: str, config: "GameConfig") -> None:
    """Dampen the heat once when the empire has entered a new era.

    New towers have to be built first, so the old level does not carry over in
    full. The first call for an empire only records the era.
    """
    if empire.ai_heat_era == era:
        return
    if empire.ai_heat_era:
        # int() rounds towards zero, for negative heat too
        empire.ai_heat = _clamp(int(empire.ai_heat * config.ai_heat["era_change_factor"]), config)
    empire.ai_heat_era = era


def slot_scale(empire: "Empire", config: "GameConfig") -> float:
    """Return the slot capacity factor for an army attacking *empire*."""
    return 1.0 + config.ai_heat["slot_factor"] * _clamp(empire.ai_heat, config)


def record_result(
    empire: "Empire",
    defender_won: bool,
    life_lost: float,
    config: "GameConfig",
) -> tuple[int, int]:
    """Apply the outcome of one AI-only battle and return ``(old, new)`` heat."""
    if not defender_won:
        step = config.ai_heat["loss"]
    elif life_lost > 0:
        step = config.ai_heat["damaged_win"]
    else:
        step = config.ai_heat["clean_win"]
    old = empire.ai_heat
    empire.ai_heat = _clamp(old + int(step), config)
    return old, empire.ai_heat
