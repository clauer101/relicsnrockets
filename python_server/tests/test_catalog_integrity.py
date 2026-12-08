"""Catalog integrity tests.

1. Every item in buildings, knowledge, structures, and critters is reachable
   from the starting items (those with no requirements) via the requirement graph.

2. Every building and knowledge item either grants at least one effect OR is
   referenced as a prerequisite by another item.
"""

from pathlib import Path

import pytest

from gameserver.loaders.item_loader import load_items
from gameserver.models.items import ItemType
from gameserver.util.eras import ERA_ORDER, ERA_ITEM_TO_INDEX

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"

_REACHABILITY_TYPES = {ItemType.BUILDING, ItemType.KNOWLEDGE, ItemType.STRUCTURE, ItemType.CRITTER}
_USEFUL_TYPES = {ItemType.BUILDING, ItemType.KNOWLEDGE}
# Era bases (BASE_<ERA>) are the era's milestone buildings: they are not required by
# anything and grant no effects by design, so they are exempt from the usefulness rule.
_ERA_BASE_PREFIX = "BASE_"


def _build_catalog():
    return {item.iid: item for item in load_items(CONFIG_DIR)}


def _reachable_iids(catalog: dict) -> set[str]:
    """BFS over the requirement graph, returns the set of all reachable IIDs.

    Era requirements (``STONE_AGE`` ... ``FUTURE``) are not catalog entries: an era
    is reachable up to the highest era of a reachable building or knowledge item.
    """
    reachable = {iid for iid, item in catalog.items() if not item.requirements}
    changed = True
    while changed:
        changed = False
        for iid, item in catalog.items():
            if iid not in reachable and all(r in reachable for r in item.requirements):
                reachable.add(iid)
                changed = True
        top = max(
            (
                ERA_ORDER.index(item.era)
                for iid, item in catalog.items()
                if iid in reachable and item.item_type in _USEFUL_TYPES and item.era in ERA_ORDER
            ),
            default=0,
        )
        for era, index in ERA_ITEM_TO_INDEX.items():
            if index <= top and era not in reachable:
                reachable.add(era)
                changed = True
    return reachable


# Computed once at collection time so parametrize IDs are stable
CATALOG = _build_catalog()
REACHABLE = _reachable_iids(CATALOG)
ALL_PREREQUISITE_IDS: set[str] = {r for item in CATALOG.values() for r in item.requirements}

_REACHABILITY_IDS = [
    iid for iid, item in CATALOG.items() if item.item_type in _REACHABILITY_TYPES
]
_USEFUL_IDS = [
    iid for iid, item in CATALOG.items()
    if item.item_type in _USEFUL_TYPES and not iid.startswith(_ERA_BASE_PREFIX)
]


def _unknown_requirements(iid: str) -> list[str]:
    """Requirements that are neither a catalog entry nor an era key."""
    return [r for r in CATALOG[iid].requirements if r not in CATALOG and r not in ERA_ITEM_TO_INDEX]


class TestReachability:
    """Every item must be reachable from items that have no requirements."""

    @pytest.mark.parametrize("iid", _REACHABILITY_IDS)
    def test_item_is_reachable(self, iid):
        missing = _unknown_requirements(iid)
        unreachable = [r for r in CATALOG[iid].requirements if r not in missing and r not in REACHABLE]
        msg_parts = []
        if missing:
            msg_parts.append(f"unknown requirements: {missing}")
        if unreachable:
            msg_parts.append(f"unreachable requirements: {unreachable}")
        assert iid in REACHABLE, (
            f"{iid} ({CATALOG[iid].item_type.value}, name={CATALOG[iid].name!r}) "
            "is not reachable" + (": " + "; ".join(msg_parts) if msg_parts else "")
        )


class TestRequirementsExist:
    """Every requirement IID must reference an existing catalog entry."""

    @pytest.mark.parametrize("iid", _REACHABILITY_IDS)
    def test_requirements_exist(self, iid):
        missing = _unknown_requirements(iid)
        assert not missing, (
            f"{iid} ({CATALOG[iid].name!r}) lists unknown requirements: {missing}"
        )


class TestUseful:
    """Every building and knowledge item must have effects or be a prerequisite."""

    @pytest.mark.parametrize("iid", _USEFUL_IDS)
    def test_item_has_effect_or_is_prerequisite(self, iid):
        item = CATALOG[iid]
        assert item.effects or iid in ALL_PREREQUISITE_IDS, (
            f"{iid} ({item.item_type.value}, name={item.name!r}) has no effects "
            "and is not a prerequisite for any other item"
        )
