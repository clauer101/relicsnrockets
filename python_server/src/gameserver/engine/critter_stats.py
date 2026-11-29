"""Effective critter stats after per-IID item upgrades (workshop).

Single source for the critter upgrade formula: the battle simulation applies it
to spawned critters, and the military response exposes the resulting values so
clients never recompute them (frontend data principle).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from gameserver.loaders.game_config_loader import CritterUpgradeDef


@dataclass(frozen=True)
class CritterStats:
    health: float
    speed: float
    armour: float


def upgraded_critter_stats(
    cu: CritterUpgradeDef | None, levels: dict[str, int],
    health: float, speed: float, armour: float,
) -> CritterStats:
    """Health, speed and armour of a critter IID after its upgrade levels."""
    if cu is None:
        return CritterStats(health, speed, armour)
    return CritterStats(
        health=health * (1.0 + (cu.health / 100.0) * levels.get("health", 0)),
        speed=speed * (1.0 + (cu.speed / 100.0) * levels.get("speed", 0)),
        armour=armour * (1.0 + (cu.armour / 100.0) * levels.get("armour", 0)),
    )
