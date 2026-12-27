"""Effective tower stats after per-IID item upgrades, and the tower sell refund.

Single source for the upgrade formulas: the battle simulation applies them per
shot, and the item response exposes the resulting values so clients never
recompute them (frontend data principle).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from gameserver.loaders.game_config_loader import GameConfig, StructureUpgradeDef
    from gameserver.models.empire import Empire
    from gameserver.models.items import ItemDetails


@dataclass(frozen=True)
class UpgradeMultipliers:
    """Multipliers derived from a tower's upgrade levels (1.0 = no upgrade)."""

    damage: float = 1.0
    range: float = 1.0
    reload: float = 1.0           # reload speed; reload time is divided by this
    effect_duration: float = 1.0
    effect_value: float = 1.0
    effect_value_inverse: float = 1.0  # for slow_ratio (lower = stronger)

    @property
    def affects_effects(self) -> bool:
        return self.effect_duration != 1.0 or self.effect_value != 1.0


def upgrade_multipliers(su: StructureUpgradeDef | None, levels: dict[str, int]) -> UpgradeMultipliers:
    """Multipliers for one tower IID from its upgrade levels."""
    if su is None:
        return UpgradeMultipliers()
    efval_lvl = levels.get("effect_value", 0)
    return UpgradeMultipliers(
        damage=1.0 + (su.damage / 100.0) * levels.get("damage", 0),
        range=1.0 + (su.range / 100.0) * levels.get("range", 0),
        reload=1.0 + (su.reload / 100.0) * levels.get("reload", 0),
        effect_duration=1.0 + (su.effect_duration / 100.0) * levels.get("effect_duration", 0),
        effect_value=1.0 + (su.effect_value / 100.0) * efval_lvl,
        effect_value_inverse=1.0 - (su.effect_value / 100.0) * efval_lvl,
    )


def upgraded_effects(effects: dict[str, float], m: UpgradeMultipliers) -> dict[str, float]:
    """Shot effects with effect_duration / effect_value upgrades applied."""
    out = dict(effects)
    if not m.affects_effects:
        return out
    for key in ("slow_duration", "burn_duration"):
        if key in out:
            out[key] = out[key] * m.effect_duration
    if "burn_dps" in out:
        out["burn_dps"] = out["burn_dps"] * m.effect_value
    if "slow_ratio" in out:
        out["slow_ratio"] = out["slow_ratio"] * m.effect_value_inverse
    if "splash_radius" in out:
        out["splash_radius"] = out["splash_radius"] * m.effect_value
    return out


def effective_structure_stats(
    item: ItemDetails, levels: dict[str, int], su: StructureUpgradeDef | None
) -> dict[str, Any]:
    """Damage, range, reload time and effects of a tower IID including upgrades
    (ruler aura debuffs are battle-time only and not included)."""
    m = upgrade_multipliers(su, levels)
    return {
        "damage": item.damage * m.damage,
        "range": item.range * m.range,
        "reload_time_ms": item.reload_time_ms / m.reload if m.reload > 0 else item.reload_time_ms,
        "effects": upgraded_effects(dict(item.effects), m),
        "upgrade_level": sum(levels.values()),
    }


def sell_refund_rate(gc: GameConfig | None, empire: Empire) -> float:
    """Fraction of a tower's gold cost refunded when it is sold."""
    base = getattr(gc, "tower_sell_refund", 0.3) if gc else 0.3
    # Never above the build cost, or selling towers would print gold.
    return min(1.0, base + empire.get_effect("tower_sell_refund_modifier", 0.0))
