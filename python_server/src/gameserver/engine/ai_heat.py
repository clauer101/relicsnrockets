"""AI heat — persistent per-player difficulty of AI armies.

A clean defense raises the heat, a lost one lowers it. The heat shifts the mean
of every random draw of the army generator (see :func:`modifiers_for_heat`).
Values come from ``ai_heat`` in game.yaml.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

if TYPE_CHECKING:
    from gameserver.loaders.game_config_loader import GameConfig
    from gameserver.models.empire import Empire


class ArmyModifiers(TypedDict):
    """Keyword arguments of ``generate_army`` that carry the heat."""

    waves_scale: float
    slot_scale: float
    next_era_offset: float
    previous_era_offset: float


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


def modifiers_for_heat(heat: int, config: "GameConfig") -> ArmyModifiers:
    """Return the generator arguments that *heat* stands for.

    The army size (waves x slots per wave) scales with ``1 + slot_factor * heat``.
    ``waves_share`` is the part of that growth that goes into the wave count
    (as the exponent), the rest goes into the slots per wave. The product of
    both scales is exactly the size factor, so the share only decides how the
    growth is distributed. On top of this, each heat point moves
    ``next_era_per_heat`` waves from the army's own era to the next one and
    ``previous_era_per_heat`` waves from the previous era to the own one.
    """
    cfg = config.ai_heat
    heat = _clamp(heat, config)
    size = max(0.05, 1.0 + cfg["slot_factor"] * heat)
    share = min(1.0, max(0.0, cfg.get("waves_share", 0.0)))
    return {
        "waves_scale": size ** share,
        "slot_scale": size ** (1.0 - share),
        "next_era_offset": cfg.get("next_era_per_heat", 0.0) * heat,
        "previous_era_offset": -cfg.get("previous_era_per_heat", 0.0) * heat,
    }


def army_modifiers(empire: "Empire", config: "GameConfig") -> ArmyModifiers:
    """Generator arguments for an army attacking *empire*."""
    return modifiers_for_heat(empire.ai_heat, config)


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
