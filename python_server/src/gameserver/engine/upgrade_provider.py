"""Upgrade provider — tech tree database.

Loads item definitions from config and provides lookup, filtering,
and requirement checking for all game items.
"""

from __future__ import annotations

from typing import Mapping

from gameserver.models.items import ItemDetails, ItemType
from gameserver.util.effects import BUILDING_BOOST_EFFECT, TOWER_BOOST_EFFECT
from gameserver.util.eras import ERA_ITEM_TO_INDEX, ERA_ORDER

# Item types whose completion unlocks an era (see EmpireService.get_current_era).
_ERA_SOURCE_TYPES = (ItemType.BUILDING, ItemType.KNOWLEDGE)


def with_implied(completed: set[str], items: Mapping[str, ItemDetails]) -> set[str]:
    """``completed`` plus everything it implies.

    - Every building its chain replaced (``builds_on``, transitively). A replaced
      building is removed from the empire, but whatever required it stays unlocked
      as long as its successor exists.
    - Every era key (``STONE_AGE`` ... ``FUTURE``) up to the empire's current era.
      The current era is the highest era of a completed building or knowledge item,
      and never below the starting era. A requirement on an era means "reached this
      era or a later one".
    """
    expanded = set(completed)
    stack = list(completed)
    top = 0  # index into ERA_ORDER: the starting era
    while stack:
        item = items.get(stack.pop())
        if item is None:
            continue
        if item.item_type in _ERA_SOURCE_TYPES and item.era in ERA_ORDER:
            top = max(top, ERA_ORDER.index(item.era))
        for pred in item.builds_on:
            if pred not in expanded:
                expanded.add(pred)
                stack.append(pred)
    expanded.update(era for era, index in ERA_ITEM_TO_INDEX.items() if index <= top)
    return expanded


class UpgradeProvider:
    """Tech tree database — read-only after initialization.

    Attributes:
        items: All item definitions keyed by IID.
    """

    def __init__(self) -> None:
        self.items: dict[str, ItemDetails] = {}

    def load(self, items: list[ItemDetails]) -> None:
        """Load item definitions into the provider."""
        self.items = {item.iid: item for item in items}

    def get(self, iid: str) -> ItemDetails | None:
        """Look up an item by IID."""
        return self.items.get(iid)

    def get_by_type(self, item_type: ItemType) -> list[ItemDetails]:
        """Return all items of a given type."""
        return [i for i in self.items.values() if i.item_type == item_type]

    def check_requirements(self, iid: str, completed: set[str]) -> bool:
        """Check if all prerequisites for an item are met."""
        item = self.items.get(iid)
        if item is None:
            return False
        completed = with_implied(completed, self.items)
        return all(req in completed for req in item.requirements)

    def superseded_buildings(self, buildings: Mapping[str, float]) -> set[str]:
        """Buildings in ``buildings`` that a successor (started or completed) has replaced."""
        return {
            pred for iid in buildings for pred in (self.items[iid].builds_on if iid in self.items else ())
            if pred in buildings
        }

    def get_costs(self, iid: str) -> dict[str, float]:
        """Return the resource costs for an item."""
        item = self.items.get(iid)
        return dict(item.costs) if item else {}

    def effect_sources(self, iid: str) -> list[tuple[str, dict[str, float]]]:
        """``(iid, own effects)`` of an item and of every building it replaced.

        A building replaces its ``builds_on`` predecessors (their effects end), so it
        also grants their effects, transitively. Order: the item itself, then its
        predecessors nearest first; a shared ancestor of merged chains appears once.

        Boost strengths are not added up along a chain: only the nearest value
        counts, and only from a building with the same footprint (the one whose
        boost tiles can be inherited).
        """
        sources: list[tuple[str, dict[str, float]]] = []
        seen: set[str] = set()
        queue = [iid]
        boosts: set[str] = set()
        footprint = self.items[iid].footprint if iid in self.items else None
        while queue:
            current = queue.pop(0)
            item = self.items.get(current)
            if current in seen or item is None:
                continue
            seen.add(current)
            effects = dict(item.effects or {})
            for key in (BUILDING_BOOST_EFFECT, TOWER_BOOST_EFFECT):
                if key not in effects:
                    continue
                if key in boosts or item.footprint != footprint:
                    del effects[key]
                else:
                    boosts.add(key)
            sources.append((current, effects))
            queue.extend(item.builds_on)
        return sources

    def get_effects(self, iid: str) -> dict[str, float]:
        """Return the passive effects granted by an item (see ``effect_sources``)."""
        total: dict[str, float] = {}
        for _src, effects in self.effect_sources(iid):
            for key, value in effects.items():
                total[key] = total.get(key, 0.0) + value
        return total

    def _is_available(self, item: ItemDetails, completed: set[str]) -> bool:
        """Requirements met, and not mutually excluded by a completed item.

        Exclusion is symmetric: an item is unavailable if it excludes an
        already-completed item, or if an already-completed item excludes it
        (matches the check in EmpireService.build_item).
        """
        completed = with_implied(completed, self.items)
        if not all(req in completed for req in item.requirements):
            return False
        if any(excl in completed for excl in item.excludes):
            return False
        return not any(item.iid in (self.items[c].excludes if c in self.items else ())
                       for c in completed)

    def unlocked_by(self, iid: str, completed: set[str]) -> list[ItemDetails]:
        """Return the buildings, knowledge, structures and critters that become
        available by completing *iid*, i.e. it is the last thing they are missing.
        """
        after = completed | {iid}
        types = (ItemType.BUILDING, ItemType.KNOWLEDGE, ItemType.STRUCTURE, ItemType.CRITTER)
        return [
            i
            for i in self.items.values()
            if i.item_type in types
            and i.iid not in after
            and self._is_available(i, after)
            and not self._is_available(i, completed)
        ]

    def available_critters(self, completed: set[str]) -> list[ItemDetails]:
        """Return all critter types whose requirements are met."""
        return [
            i
            for i in self.items.values()
            if i.item_type == ItemType.CRITTER
            and self._is_available(i, completed)
        ]

    def available_items(self, item_type: ItemType, completed: set[str]) -> list[ItemDetails]:
        """Return all items of *item_type* whose requirements are met and are
        not excluded by an already-completed item."""
        return [
            i
            for i in self.items.values()
            if i.item_type == item_type
            and self._is_available(i, completed)
        ]
