"""Workshop view model — per-stat upgrade rows for unlocked towers and critters.

Single source for which stats an item can upgrade and what each level does:
the buy handler validates against `applicable_stats()`, and the workshop
response carries current / next values and prices so clients never recompute
them (frontend data principle). Values come from the same formulas the battle
uses (structure_stats.py, critter_stats.py).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Callable

from gameserver.engine.upgrade_provider import with_implied
from gameserver.engine.critter_stats import upgraded_critter_stats
from gameserver.engine.structure_stats import effective_structure_stats
from gameserver.models.items import ItemType

if TYPE_CHECKING:
    from gameserver.loaders.game_config_loader import GameConfig
    from gameserver.models.empire import Empire
    from gameserver.models.items import ItemDetails

MAX_UPGRADE_LEVEL = 20

STRUCTURE_STATS = ("damage", "range", "reload", "effect_duration", "effect_value")
CRITTER_STATS = ("health", "speed", "armour")


@dataclass(frozen=True)
class StatView:
    """How one upgrade stat of an item is shown: label, unit and value getter."""

    stat: str
    label: str
    unit: str
    value: Callable[[dict[str, Any]], float]  # effective stats → displayed value


def applicable_stats(item: ItemDetails) -> list[StatView]:
    """Upgrade stats that affect `item`, in display order.

    effect_duration / effect_value only exist for towers whose shot effects carry
    a matching key (the battle ignores them otherwise).
    """
    if item.item_type == ItemType.CRITTER:
        return [
            StatView("health", "Health", "", lambda s: s["health"]),
            StatView("speed", "Speed", "hex/s", lambda s: s["speed"]),
            StatView("armour", "Armour", "", lambda s: s["armour"]),
        ]
    if item.item_type != ItemType.STRUCTURE:
        return []
    efx = item.effects or {}
    views = [
        StatView("damage", "Damage", "", lambda s: s["damage"]),
        StatView("range", "Range", "hex", lambda s: s["range"]),
        StatView("reload", "Reload Time", "s", lambda s: s["reload_time_ms"] / 1000.0),
    ]
    if "slow_duration" in efx:
        views.append(StatView("effect_duration", "Slow Duration", "s", lambda s: s["effects"]["slow_duration"] / 1000.0))
    elif "burn_duration" in efx:
        views.append(StatView("effect_duration", "Burn Duration", "s", lambda s: s["effects"]["burn_duration"] / 1000.0))
    if "splash_radius" in efx:
        views.append(StatView("effect_value", "Splash Radius", "hex", lambda s: s["effects"]["splash_radius"]))
    elif "slow_ratio" in efx:
        views.append(StatView("effect_value", "Slow Effect", "", lambda s: s["effects"]["slow_ratio"]))
    elif "burn_dps" in efx:
        views.append(StatView("effect_value", "Burn DPS", "", lambda s: s["effects"]["burn_dps"]))
    return views


def _effective(item: ItemDetails, levels: dict[str, int], gc: GameConfig | None) -> dict[str, Any]:
    if item.item_type == ItemType.STRUCTURE:
        return effective_structure_stats(item, levels, gc.structure_upgrades if gc else None)
    c = upgraded_critter_stats(gc.critter_upgrades if gc else None, levels, item.health, item.speed, item.armour)
    return {"health": c.health, "speed": c.speed, "armour": c.armour}


def workshop_item(
    item: ItemDetails, empire: Empire, gc: GameConfig | None, price: float, era_index: int,
) -> dict[str, Any]:
    """One item of the workshop: its upgrade rows with current / next values."""
    levels = dict(empire.item_upgrades.get(item.iid, {}))
    current = _effective(item, levels, gc)
    gold = empire.resources.get("gold", 0.0)
    stats = []
    for view in applicable_stats(item):
        level = levels.get(view.stat, 0)
        value = view.value(current)
        maxed = level >= MAX_UPGRADE_LEVEL
        next_value = None
        if not maxed and value:
            next_value = round(view.value(_effective(item, {**levels, view.stat: level + 1}, gc)), 4)
        stats.append({
            "stat": view.stat,
            "label": view.label,
            "unit": view.unit,
            "level": level,
            "maxed": maxed,
            "value": round(value, 4) if value else None,  # None: the item lacks this stat
            "next_value": next_value,
        })
    return {
        "iid": item.iid,
        "name": item.name,
        "kind": "structure" if item.item_type == ItemType.STRUCTURE else "critter",
        "era_index": era_index,
        "sprite": item.sprite or "",
        "animation": item.animation,
        "upgrade_level": sum(levels.values()),
        # The price depends on the item's total levels, not on the stat
        "price": round(price, 2),
        "can_afford": price > 0 and gold >= price,
        "stats": stats,
    }


def workshop_view(
    empire: Empire, items: list[ItemDetails], completed: set[str], gc: GameConfig | None,
    price_for: Callable[[str], float], era_index: dict[str, int],
) -> dict[str, list[dict[str, Any]]]:
    """Unlocked towers and (non-boss) critters, newest first."""
    out: dict[str, list[dict[str, Any]]] = {"structures": [], "critters": []}
    completed = with_implied(completed, {i.iid: i for i in items})
    for item in reversed(items):
        if item.item_type == ItemType.STRUCTURE:
            key = "structures"
        elif item.item_type == ItemType.CRITTER and not item.is_boss:
            key = "critters"
        else:
            continue
        if not all(r in completed for r in item.requirements):
            continue
        out[key].append(workshop_item(item, empire, gc, price_for(item.iid), era_index.get(item.iid, 0)))
    return out
