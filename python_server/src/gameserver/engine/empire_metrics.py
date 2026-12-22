"""Pure functions that value an empire's holdings (gold, effort, tiles).

Shared by ``/api/season-results`` and the telemetry sampler.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from gameserver.models.items import ItemType
# Tile values on the hex map that are not towers or other structures.
NON_TOWER_TILE_TYPES = frozenset(
    {"path", "castle", "spawnpoint", "empty", "void", "blocked", ""})

if TYPE_CHECKING:
    from gameserver.models.army import Army
    from gameserver.models.empire import Empire
    from gameserver.models.items import ItemDetails


@dataclass(frozen=True)
class WorkshopTotals:
    """Gold spent on workshop upgrades and the most upgraded tower / critter."""

    gold: float = 0.0
    max_tower_levels: int = 0
    max_tower_name: str = ""
    max_critter_levels: int = 0
    max_critter_name: str = ""


def placed_tower_iids(empire: "Empire", items: dict[str, "ItemDetails"]) -> list[str]:
    """IIDs of all structures placed on the empire's hex map."""
    result: list[str] = []
    for tile_val in empire.hex_map.values():
        iid = tile_val.get("type") if isinstance(tile_val, dict) else tile_val
        if iid and iid not in NON_TOWER_TILE_TYPES and iid in items:
            result.append(iid)
    return result


def tower_gold(iids: list[str], items: dict[str, "ItemDetails"]) -> float:
    """Gold cost of the given structures."""
    return sum((items[i].costs.get("gold", 0.0) for i in iids if i in items), 0.0)


def army_gold(armies: list["Army"], items: dict[str, "ItemDetails"]) -> float:
    """Critter value times estimated critter count, summed over all waves."""
    total = 0.0
    for army in armies:
        for wave in army.waves:
            item = items.get(wave.iid)
            if item:
                slot_cost = item.slots if item.slots > 0 else 1.0
                total += item.value * math.floor(wave.slots / slot_cost)
    return total


def workshop_totals(
    empire: "Empire",
    items: dict[str, "ItemDetails"],
    era_index: dict[str, int],
    base_costs: list[Any],
) -> WorkshopTotals:
    """Gold invested in upgrades: ``base_cost × Σn²`` for n = 1..levels per item."""
    gold = 0.0
    best: dict[ItemType, tuple[int, str]] = {}
    for iid, stats in empire.item_upgrades.items():
        n = sum(stats.values())
        if n <= 0:
            continue
        era_idx = era_index.get(iid, 0)
        if era_idx < len(base_costs):
            base_cost = base_costs[era_idx]
        else:
            base_cost = base_costs[-1] if base_costs else 0.0
        gold += base_cost * n * (n + 1) * (2 * n + 1) / 6
        item = items.get(iid)
        if item is not None and n > best.get(item.item_type, (0, ""))[0]:
            best[item.item_type] = (n, item.name or iid)
    tower = best.get(ItemType.STRUCTURE, (0, ""))
    critter = best.get(ItemType.CRITTER, (0, ""))
    return WorkshopTotals(gold, tower[0], tower[1], critter[0], critter[1])


def completed_effort(
    progress: dict[str, float], items: dict[str, "ItemDetails"],
) -> tuple[float, int]:
    """Total effort and number of completed entries of ``buildings`` / ``knowledge``."""
    done = [iid for iid, remaining in progress.items() if remaining == 0.0 and iid in items]
    return sum((items[iid].effort for iid in done), 0.0), len(done)


def territory_tiles(empire: "Empire") -> int:
    """Number of owned tiles (neither void nor empty)."""
    return sum(
        1 for v in empire.hex_map.values()
        if (v.get("type") if isinstance(v, dict) else v) not in ("void", "empty", None, "")
    )
