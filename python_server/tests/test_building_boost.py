"""Building boost: affected tiles, boosted production and tower stats."""

import pytest

from gameserver.engine.building_boost import (
    boost_building_effects, boost_by_cell, boost_cells, boost_tower_stats, building_boosters, find_boosters, ring_tiles,
)
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.loaders.item_loader import _boost_neighbors
from gameserver.models.empire import Empire
from gameserver.models.footprints import FOOTPRINTS
from gameserver.models.hex import HexCoord
from gameserver.models.items import ItemDetails, ItemType
from gameserver.util.events import EventBus


def _building(iid: str, effects: dict[str, float], **kwargs: object) -> ItemDetails:
    return ItemDetails(iid=iid, item_type=ItemType.BUILDING, effects=effects, **kwargs)  # type: ignore[arg-type]


@pytest.fixture
def upgrades() -> UpgradeProvider:
    provider = UpgradeProvider()
    provider.load([
        _building("BOOST", {"building_boost_effect": 0.5}, building_boost_neighbor=["a1", "a3", "a4"]),
        _building("FARM", {"gold_offset": 2.0, "siege_offset": 10.0}),
        _building("ARMORY", {"tower_boost_effect": 0.25}, building_boost_neighbor=["a1", "a3"]),
    ])
    return provider


def _tile(iid: str) -> dict[str, object]:
    return {"type": "building", "iid": iid}


def test_single_tile_numbering_is_clockwise_from_north() -> None:
    assert ring_tiles([(0, 0)], 1) == [(0, -1), (1, -1), (1, 0), (0, 1), (-1, 1), (-1, 0)]


@pytest.mark.parametrize("footprint", FOOTPRINTS)
@pytest.mark.parametrize("distance", [1, 2])
def test_ring_numbering_walks_neighbor_by_neighbor(footprint: str, distance: int) -> None:
    ring = [HexCoord(*c) for c in ring_tiles(FOOTPRINTS[footprint], distance)]
    steps = [a.distance_to(b) for a, b in zip(ring, ring[1:] + ring[:1])]
    # Second rings have no gaps either: consecutive numbers always touch.
    assert steps == [1] * len(ring)


@pytest.mark.parametrize("name", ["n", "a0", "a7", "b13", "c1"])
def test_unknown_tile_name_is_rejected(name: str) -> None:
    with pytest.raises(ValueError):
        _boost_neighbors("X", {"building_boost_neighbor": [name]})


def test_successor_inherits_tiles_only_with_same_footprint() -> None:
    provider = UpgradeProvider()
    provider.load([
        _building("OLD", {"building_boost_effect": 0.2}, building_boost_neighbor=["a1"]),
        _building("SAME", {}, builds_on=["OLD"]),
        _building("BIGGER", {}, builds_on=["OLD"], footprint="2-strip"),
    ])
    [booster] = find_boosters({"0,0": _tile("SAME")}, {"SAME": 0.0}, provider)
    assert booster.cells == {(0, -1)}
    hex_map = {"0,0": _tile("BIGGER"), "1,0": _tile("BIGGER")}
    assert find_boosters(hex_map, {"BIGGER": 0.0}, provider) == []


def test_named_tiles_around_a_two_tile_building(upgrades: UpgradeProvider) -> None:
    hex_map = {"0,0": _tile("BOOST"), "1,0": _tile("BOOST")}
    [booster] = find_boosters(hex_map, {"BOOST": 0.0}, upgrades)
    assert booster.cells == {(0, -1), (2, -1), (2, 0)}


def test_multi_tile_building_is_boosted_once(upgrades: UpgradeProvider) -> None:
    hex_map = {"0,0": _tile("BOOST"), "1,0": _tile("FARM"), "0,1": _tile("FARM")}
    boosters = find_boosters(hex_map, {"BOOST": 0.0, "FARM": 0.0}, upgrades)
    assert [b.building_value for b in building_boosters(hex_map, boosters)["FARM"]] == [0.5]


def test_unfinished_booster_does_not_boost(upgrades: UpgradeProvider) -> None:
    hex_map = {"0,0": _tile("BOOST"), "1,0": _tile("FARM")}
    boosters = find_boosters(hex_map, {"BOOST": 5.0, "FARM": 0.0}, upgrades)
    assert boosters[0].cells  # still shown on the map
    assert boost_by_cell(boosters) == {}
    assert building_boosters(hex_map, boosters) == {}


def test_recalculate_boosts_building_effects(upgrades: UpgradeProvider) -> None:
    service = EmpireService(upgrades, EventBus())
    empire = Empire(uid=1, name="t", buildings={"BOOST": 0.0, "FARM": 0.0})
    empire.hex_map = {"0,0": _tile("BOOST"), "1,0": _tile("FARM")}
    service.recalculate_effects(empire)
    assert empire.effects["gold_offset"] == pytest.approx(3.0)
    assert empire.effects["siege_offset"] == pytest.approx(15.0)
    assert "building_boost_effect" not in empire.effects
    assert empire.boost_cells == {}  # a building boost leaves towers alone


def test_tower_boost_leaves_buildings_alone(upgrades: UpgradeProvider) -> None:
    service = EmpireService(upgrades, EventBus())
    empire = Empire(uid=1, name="t", buildings={"ARMORY": 0.0, "FARM": 0.0})
    empire.hex_map = {"0,0": _tile("ARMORY"), "1,0": _tile("FARM")}
    service.recalculate_effects(empire)
    assert empire.effects["gold_offset"] == pytest.approx(2.0)
    assert "tower_boost_effect" not in empire.effects
    assert empire.boost_cells == {(0, -1): 0.25, (1, 0): 0.25}


def test_boost_skips_unlocks_and_vision() -> None:
    effects = {
        "travel_offset": -600.0, "enable_army": 1.0, "spy_ruler": 1.0, "ruler_unlock": 1.0,
        "map_vision_radius_offset": 1.0, "tower_boost_effect": 0.2,
    }
    assert boost_building_effects(effects, 0.5) == {**effects, "travel_offset": -900.0}


def test_tower_stats() -> None:
    stats = {
        "damage": 10.0, "range": 2.0, "reload_time_ms": 1500.0,
        "effects": {"burn_dps": 4.0, "slow_ratio": 0.6, "burn_duration": 1000.0},
    }
    boosted = boost_tower_stats(stats, 0.5)
    assert boosted["damage"] == pytest.approx(15.0)
    assert boosted["range"] == 2.0
    assert boosted["reload_time_ms"] == pytest.approx(1000.0)
    assert boosted["effects"] == pytest.approx({"burn_dps": 6.0, "slow_ratio": 0.4, "burn_duration": 1000.0})


def test_boost_is_replaced_not_added_along_a_chain():
    up = UpgradeProvider()
    up.load([
        _building("OLD", {"building_boost_effect": 0.1, "gold_offset": 1.0}),
        _building("NEW", {"building_boost_effect": 0.15, "gold_offset": 1.0}, builds_on=["OLD"]),
        _building("WIDE", {}, builds_on=["NEW"], footprint="2-strip"),
    ])
    assert up.get_effects("NEW") == {"building_boost_effect": 0.15, "gold_offset": 2.0}
    assert up.get_effects("WIDE") == {"gold_offset": 2.0}


def test_boost_cells_are_the_named_tiles_around_the_footprint(upgrades: UpgradeProvider) -> None:
    assert boost_cells(upgrades, "BOOST") == [[0, -1], [0, 1], [1, 0]]  # a1, a4, a3 (sorted)
    assert boost_cells(upgrades, "FARM") == []
