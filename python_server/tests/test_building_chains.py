"""Buildings form chains via ``builds_on`` (an IID or a list of IIDs)."""

from pathlib import Path

import yaml

CONFIG = Path(__file__).resolve().parents[1] / "config" / "buildings.yaml"
ERAS = ["stone", "neolithic", "bronze", "iron", "medieval",
        "renaissance", "industrial", "modern", "future"]


def _buildings() -> dict:
    return yaml.safe_load(CONFIG.read_text())


def _parents(attrs: dict) -> list[str]:
    value = attrs.get("builds_on") or []
    return [value] if isinstance(value, str) else list(value)


def test_builds_on_references_existing_earlier_era_building() -> None:
    b = _buildings()
    for iid, attrs in b.items():
        for prev in _parents(attrs):
            assert prev in b, f"{iid}: unknown builds_on {prev}"
            assert ERAS.index(b[prev]["era"]) < ERAS.index(attrs["era"]), (
                f"{iid}: builds_on {prev} must be from an earlier era"
            )


def test_each_predecessor_has_exactly_one_successor() -> None:
    """A predecessor is replaced by one building only; two successors would make one of them unplaceable."""
    b = _buildings()
    successors: dict[str, list[str]] = {}
    for iid, attrs in b.items():
        for prev in _parents(attrs):
            successors.setdefault(prev, []).append(iid)
    shared = {prev: sorted(iids) for prev, iids in successors.items() if len(iids) > 1}
    assert not shared, f"predecessor shared by several buildings (builds_on must be unique): {shared}"


def test_exclusive_buildings_are_in_no_chain() -> None:
    b = _buildings()
    in_chain = {iid for iid, a in b.items() if _parents(a)}
    in_chain |= {p for a in b.values() for p in _parents(a)}
    exclusive = {iid for iid, a in b.items() if a.get("excludes")}
    assert not (in_chain & exclusive), in_chain & exclusive


def test_footprint_covers_sum_of_predecessors() -> None:
    """A building that builds on others needs at least as many tiles as all of them."""
    from gameserver.models.footprints import DEFAULT_FOOTPRINT, FOOTPRINTS

    b = _buildings()

    def tiles(iid: str) -> int:
        return len(FOOTPRINTS[b[iid].get("footprint", DEFAULT_FOOTPRINT)])

    for iid, attrs in b.items():
        parents = _parents(attrs)
        if parents:
            need = sum(tiles(p) for p in parents)
            assert tiles(iid) >= need, (
                f"{iid}: {tiles(iid)} tiles < {need} (builds on {parents})"
            )


def test_superseded_buildings_and_requirements_follow_the_successor() -> None:
    from gameserver.engine.upgrade_provider import UpgradeProvider, with_implied
    from gameserver.loaders.item_loader import load_items

    provider = UpgradeProvider()
    provider.load(load_items(CONFIG.parent))
    # A successor that is started or completed supersedes its predecessor
    assert provider.superseded_buildings({"EPIC_DRAWINGS": 0.0, "SCRIBE_HUT": 10.0}) == {"EPIC_DRAWINGS"}
    assert provider.superseded_buildings({"EPIC_DRAWINGS": 0.0}) == set()
    # Whatever required the replaced building stays unlocked through its successor
    assert "EPIC_DRAWINGS" in with_implied({"SCRIBE_HUT"}, provider.items)


def test_successor_grants_effects_of_replaced_buildings() -> None:
    """The YAML holds own effects; a successor also grants those of every building it replaced."""
    from gameserver.engine.empire_service import EmpireService
    from gameserver.engine.upgrade_provider import UpgradeProvider
    from gameserver.loaders.item_loader import load_items
    from gameserver.models.empire import Empire
    from gameserver.util.events import EventBus

    provider = UpgradeProvider()
    provider.load(load_items(CONFIG.parent))
    own = {iid: provider.items[iid].effects for iid in ("STONE_CIRCLE", "BURIAL_MOUND", "CHAPEL")}

    assert provider.get_effects("STONE_CIRCLE") == own["STONE_CIRCLE"]
    chapel = provider.get_effects("CHAPEL")
    assert chapel["culture_offset"] == sum(e["culture_offset"] for e in own.values())
    # The shown effects are non-destructive: the loaded item keeps its own values
    assert provider.items["CHAPEL"].effects["culture_offset"] == own["CHAPEL"]["culture_offset"]

    # Merged chains count a shared ancestor once (FORGE <- TOOL_SHOP, BRONZE_FOUNDRY <- KILN)
    forge = provider.get_effects("FORGE")
    kiln = provider.items["KILN"].effects["build_speed_offset"]
    offsets = [provider.items[i].effects.get("build_speed_offset", 0)
               for i in ("FORGE", "TOOL_SHOP", "BRONZE_FOUNDRY")]
    assert abs(forge["build_speed_offset"] - (sum(offsets) + kiln)) < 1e-9

    # A predecessor still listed next to its finished successor is not counted twice
    service = EmpireService(provider, EventBus())
    empire = Empire(uid=1, name="t")
    empire.buildings = {"STONE_CIRCLE": 0, "BURIAL_MOUND": 0}
    service.recalculate_effects(empire)
    assert abs(empire.effects["culture_offset"] - provider.get_effects("BURIAL_MOUND")["culture_offset"]) < 1e-9


def test_effect_sources_list_the_building_then_its_predecessors() -> None:
    from gameserver.engine.upgrade_provider import UpgradeProvider
    from gameserver.loaders.item_loader import load_items

    provider = UpgradeProvider()
    provider.load(load_items(CONFIG.parent))
    assert [iid for iid, _ in provider.effect_sources("CHAPEL")] == ["CHAPEL", "BURIAL_MOUND", "STONE_CIRCLE"]
    forge = [iid for iid, _ in provider.effect_sources("FORGE")]
    assert forge[0] == "FORGE" and forge.count("KILN") == 1


def test_era_requirement_is_met_at_that_era_or_later() -> None:
    from gameserver.engine.upgrade_provider import UpgradeProvider, with_implied
    from gameserver.loaders.item_loader import load_items
    from gameserver.models.items import ItemType

    provider = UpgradeProvider()
    provider.load(load_items(CONFIG.parent))
    # The starting era is always reached, later eras only once a building or knowledge of them is done
    assert "STONE_AGE" in with_implied(set(), provider.items)
    assert "NEOLITHIC" not in with_implied(set(), provider.items)
    neolithic_done = next(
        i.iid for i in provider.items.values()
        if i.item_type in (ItemType.BUILDING, ItemType.KNOWLEDGE) and i.era == "neolithic"
    )
    implied = with_implied({neolithic_done}, provider.items)
    assert {"STONE_AGE", "NEOLITHIC"} <= implied and "BRONZE_AGE" not in implied
    # Bases need their own era: not available before it, available once it is reached
    assert not provider.check_requirements("BASE_BRONZE", set())
    assert not provider.check_requirements("BASE_BRONZE", implied | {"BRONZE_AGE"})  # builds on BASE_NEOLITHIC
    assert provider.check_requirements("BASE_BRONZE", implied | {"BRONZE_AGE", "BASE_NEOLITHIC"})
    assert provider.check_requirements("BASE_STONE", with_implied(set(), provider.items))
