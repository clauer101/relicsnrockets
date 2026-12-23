"""Era dependency integrity tests for structures and critters.

Reads the `era:` field directly from each item in the YAML files to determine
which era each item belongs to, then verifies two invariants:

1. Every structure and critter has at least one requirement from its own era
   (either a building or a knowledge item that also lives in the same era,
   OR another structure/critter in the same era).

2. No requirement of a structure or critter is a knowledge or building item
   from a *later* era than the item itself.
"""

from pathlib import Path

import pytest
import yaml

from gameserver.loaders.item_loader import load_items
from gameserver.models.items import ItemType
from gameserver.util.eras import ERA_ORDER

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"


def _parse_era_map(yaml_path: Path) -> dict[str, str]:
    """Return {IID: era_key} by reading the `era:` field of each top-level item."""
    data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
    return {
        iid: item["era"]
        for iid, item in data.items()
        if isinstance(item, dict) and "era" in item
    }


# ── Build lookup tables ───────────────────────────────────────────────────────
CATALOG = {item.iid: item for item in load_items(CONFIG_DIR)}

# Era assignment for each item type
_STRUCTURE_ERAS = _parse_era_map(CONFIG_DIR / "structures.yaml")
_CRITTER_ERAS   = _parse_era_map(CONFIG_DIR / "critters.yaml")
_BUILDING_ERAS  = _parse_era_map(CONFIG_DIR / "buildings.yaml")
_KNOWLEDGE_ERAS = _parse_era_map(CONFIG_DIR / "knowledge.yaml")

# Combined map for all items that have an era
_ALL_ERAS: dict[str, str] = {
    **_BUILDING_ERAS, **_KNOWLEDGE_ERAS,
    **_STRUCTURE_ERAS, **_CRITTER_ERAS,
}

ERA_INDEX: dict[str, int] = {era: i for i, era in enumerate(ERA_ORDER)}


def _era_index(iid: str) -> int | None:
    era = _ALL_ERAS.get(iid)
    return ERA_INDEX[era] if era else None


# ── Parametrize IDs ───────────────────────────────────────────────────────────
_STRUCTURE_IDS = [iid for iid in CATALOG if CATALOG[iid].item_type == ItemType.STRUCTURE]
_CRITTER_IDS   = [iid for iid in CATALOG if CATALOG[iid].item_type == ItemType.CRITTER]
_SC_IDS        = _STRUCTURE_IDS + _CRITTER_IDS
_KNOWLEDGE_ONLY_IDS = [iid for iid in CATALOG if CATALOG[iid].item_type == ItemType.KNOWLEDGE]


# =============================================================================
# Test 1: at least one requirement from the item's own era
# =============================================================================

class TestAtLeastOneOwnEraRequirement:
    """Each structure and critter must have ≥1 requirement from its own era."""

    @pytest.mark.parametrize("iid", _SC_IDS)
    def test_has_own_era_requirement(self, iid):
        item = CATALOG[iid]
        own_era = _ALL_ERAS.get(iid)
        if own_era is None:
            pytest.skip(f"{iid} has no era annotation in YAML sections")

        reqs = item.requirements
        if not reqs:
            pytest.skip(f"{iid} has no requirements (starter item)")

        own_era_reqs = [r for r in reqs if _ALL_ERAS.get(r) == own_era]
        assert own_era_reqs, (
            f"{iid} (era={own_era}) has no requirement from its own era. "
            f"Requirements: {reqs} — their eras: "
            f"{[_ALL_ERAS.get(r, '?') for r in reqs]}"
        )


# =============================================================================
# Test 1b: buildings need at least one knowledge requirement from their own era
# =============================================================================

_BUILDING_IDS = [iid for iid in CATALOG if CATALOG[iid].item_type == ItemType.BUILDING]


# Era base buildings are gated by the previous era's chain, not by knowledge.
_BASE_ERA_BUILDINGS = {iid for iid in _BUILDING_IDS if iid.startswith("BASE_")}
# Other deliberate exceptions (no own-era knowledge requirement by design).
_OWN_ERA_KNOWLEDGE_EXEMPT = _BASE_ERA_BUILDINGS | {"FIRE_PLACE"}


class TestBuildingHasOwnEraKnowledge:
    """A completed building unlocks its era (see EmpireService.get_current_era),
    so every building must require at least one *knowledge* item from its own
    era. Otherwise a player reaches the era without researching anything there."""

    @pytest.mark.parametrize("iid", _BUILDING_IDS)
    def test_has_own_era_knowledge_requirement(self, iid):
        if iid in _OWN_ERA_KNOWLEDGE_EXEMPT:
            pytest.skip(f"{iid} is exempt from the own-era knowledge rule")
        item = CATALOG[iid]
        own_era = _ALL_ERAS.get(iid)
        if own_era is None:
            pytest.skip(f"{iid} has no era annotation in YAML sections")

        if not item.requirements:
            pytest.skip(f"{iid} has no requirements (starter item)")

        own_era_knowledge = [
            r for r in item.requirements
            if r in _KNOWLEDGE_ERAS and _KNOWLEDGE_ERAS[r] == own_era
        ]
        assert own_era_knowledge, (
            f"{iid} (era={own_era}) has no knowledge requirement from its own era. "
            f"Requirements: {item.requirements} — their eras: "
            f"{[_ALL_ERAS.get(r, '?') for r in item.requirements]}"
        )


# =============================================================================
# Test 2: no requirement from a later era
# =============================================================================

class TestNoLaterEraRequirement:
    """No requirement of a structure/critter may come from a later era."""

    @pytest.mark.parametrize("iid", _SC_IDS)
    def test_no_future_era_requirement(self, iid):
        item = CATALOG[iid]
        own_era = _ALL_ERAS.get(iid)
        if own_era is None:
            pytest.skip(f"{iid} has no era annotation in YAML sections")

        own_idx = ERA_INDEX[own_era]

        # Only check knowledge and building requirements (not other structures/critters)
        kb_types = {ItemType.KNOWLEDGE, ItemType.BUILDING}
        later_reqs = [
            r for r in item.requirements
            if CATALOG.get(r) and CATALOG[r].item_type in kb_types
            and _era_index(r) is not None
            and _era_index(r) > own_idx
        ]
        assert not later_reqs, (
            f"{iid} (era={own_era}) requires knowledge/building from a later era: "
            + ", ".join(f"{r}({_ALL_ERAS.get(r)})" for r in later_reqs)
        )


# =============================================================================
# Test 3: at least one knowledge requirement
# =============================================================================

_KNOWLEDGE_IDS: set[str] = set(_KNOWLEDGE_ERAS.keys())


class TestAtLeastOneKnowledgeRequirement:
    """Every structure and critter must require at least one knowledge item."""

    @pytest.mark.parametrize("iid", _SC_IDS)
    def test_has_knowledge_requirement(self, iid: str) -> None:
        item = CATALOG[iid]
        reqs = item.requirements
        if not reqs:
            pytest.skip(f"{iid} has no requirements (starter item)")
        knowledge_reqs = [r for r in reqs if r in _KNOWLEDGE_IDS]
        assert knowledge_reqs, (
            f"{iid} has no knowledge requirement. "
            f"Requirements: {reqs}"
        )


# =============================================================================
# Test 4: knowledge items require own-era or predecessor-era prerequisites
# =============================================================================

class TestKnowledgeRequiresOwnOrPredecessorEra:
    """Each knowledge item must have ≥1 requirement from its own era or the
    immediately preceding era (no skipping straight past the predecessor era)."""

    @pytest.mark.parametrize("iid", _KNOWLEDGE_ONLY_IDS)
    def test_has_own_or_predecessor_era_requirement(self, iid):
        item = CATALOG[iid]
        own_era = _ALL_ERAS.get(iid)
        if own_era is None:
            pytest.skip(f"{iid} has no era annotation in YAML sections")

        reqs = item.requirements
        if not reqs:
            pytest.skip(f"{iid} has no requirements (starter item)")

        own_idx = ERA_INDEX[own_era]
        allowed_idx = {own_idx, own_idx - 1}
        near_era_reqs = [r for r in reqs if _era_index(r) in allowed_idx]
        assert near_era_reqs, (
            f"{iid} (era={own_era}) has no requirement from its own or predecessor "
            f"era. Requirements: {reqs} — their eras: "
            f"{[_ALL_ERAS.get(r, '?') for r in reqs]}"
        )
