"""Building placement on the hex map: engine rules, handlers, map-save protection."""

from __future__ import annotations

import pytest

from gameserver.engine.building_placement import (
    REASON_BATTLE_PATH,
    REASON_OCCUPIED,
    REASON_OUTSIDE,
    REASON_PATH_BLOCKED,
    REASON_WATER,
    add_swaps,
    building_anchor,
    building_cells,
    check_placement,
    tower_spots,
    place_building,
    placement_spots,
    reconcile_building_tiles,
    swap_target,
    swap_tiles,
)
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.main import Services
from gameserver.models.empire import Empire
from gameserver.models.items import ItemDetails, ItemType
from gameserver.models.messages import MapSaveRequest
from gameserver.models.tile_types import NON_TOWER_TILE_TYPES
from gameserver.network.handlers import (
    handle_building_move,
    handle_tower_move,
    handle_tower_spots,
    handle_building_spots,
    handle_map_save_request,
    handle_new_item,
)
from gameserver.util.events import EventBus


def _two_lane_map() -> dict:
    """Spawn at 0,0, castle at 6,0, two more lanes at r=1 and r=2, a void tile."""
    tiles: dict = {"0,0": "spawnpoint", "6,0": "castle"}
    for q in range(1, 6):
        tiles[f"{q},0"] = "empty"
    for q in range(0, 7):
        tiles[f"{q},1"] = "empty"
        tiles[f"{q},2"] = "empty"
    tiles["7,1"] = "void"
    return tiles


def _corridor_map() -> dict:
    """A single-lane corridor: any building on it blocks the path."""
    tiles: dict = {"0,0": "spawnpoint", "4,0": "castle"}
    for q in range(1, 4):
        tiles[f"{q},0"] = "empty"
    return tiles


def _items() -> list[ItemDetails]:
    def b(iid: str, footprint: str, effort: int = 20, costs: dict | None = None, reqs: list | None = None,
          builds_on: list | None = None):
        return ItemDetails(
            iid=iid, name=iid, item_type=ItemType.BUILDING, effort=effort,
            costs=costs or {}, requirements=reqs or ["INIT"], effects={}, footprint=footprint,
            builds_on=builds_on or [],
        )
    return [
        ItemDetails(iid="INIT", name="Init", item_type=ItemType.BUILDING, effort=0,
                    costs={}, requirements=[], effects={}),
        b("HUT", "single", costs={"gold": 10.0}),
        b("LONGHOUSE", "2-strip"),
        b("HALL", "3-triangle"),
        b("MANOR", "2-strip", builds_on=["HUT"]),
        b("KEEP", "3-triangle", builds_on=["HUT", "LONGHOUSE"]),
        ItemDetails(iid="ARROW", name="Arrow", item_type=ItemType.STRUCTURE, effort=0,
                    costs={"gold": 5.0}, requirements=[], effects={}),
    ]


@pytest.fixture(autouse=True)
def _unfreeze():
    from gameserver.engine.global_state import set_season_reset_triggered
    set_season_reset_triggered(False)
    yield
    set_season_reset_triggered(False)


@pytest.fixture
def svc():
    import gameserver.network.handlers as handlers
    s = Services()
    s.event_bus = EventBus()
    s.upgrade_provider = UpgradeProvider()
    s.upgrade_provider.load(_items())
    s.empire_service = EmpireService(s.upgrade_provider, s.event_bus)
    empire = Empire(
        uid=7, name="Builder", resources={"gold": 100.0, "culture": 0.0, "life": 10.0},
        buildings={"INIT": 0.0}, hex_map=_two_lane_map(),
    )
    s.empire_service.register(empire)
    handlers._services = s
    return s


def _empire(svc) -> Empire:
    return svc.empire_service.get(7)


def _msg(**fields):
    from gameserver.network.rest_api import _stub_message
    return _stub_message(**fields)


# -- engine rules ---------------------------------------------------------

def test_valid_single_and_multi_tile_placement():
    m = _two_lane_map()
    assert check_placement(m, "HUT", "single", 2, 1) is None
    assert check_placement(m, "LONGHOUSE", "2-strip", 2, 1) is None
    assert check_placement(m, "HALL", "3-triangle", 1, 0) is None


def test_outside_territory_and_void():
    m = _two_lane_map()
    assert check_placement(m, "HUT", "single", 20, 20) == REASON_OUTSIDE
    assert check_placement(m, "HUT", "single", 7, 1) == REASON_OUTSIDE
    # 2-strip anchored on the last owned tile sticks out into the void.
    assert check_placement(m, "LONGHOUSE", "2-strip", 6, 1) == REASON_OUTSIDE


def test_every_footprint_tile_must_be_free():
    m = _two_lane_map()
    assert check_placement(m, "LONGHOUSE", "2-strip", 5, 0) == REASON_OCCUPIED  # 6,0 is the castle
    assert check_placement(m, "HUT", "single", 0, 0) == REASON_OCCUPIED


def test_path_must_stay_open():
    m = _corridor_map()
    assert check_placement(m, "HUT", "single", 2, 0) == REASON_PATH_BLOCKED
    # Touching the path is fine while another lane exists.
    assert check_placement(_two_lane_map(), "HUT", "single", 2, 0) is None


def test_active_battle_path_is_off_limits():
    m = _two_lane_map()
    assert check_placement(m, "HUT", "single", 2, 0, {(2, 0)}) == REASON_BATTLE_PATH
    assert check_placement(m, "HUT", "single", 2, 1, {(2, 0)}) is None


def test_move_may_overlap_own_tiles():
    from gameserver.engine.building_placement import footprint_cells, place_building
    m = _two_lane_map()
    place_building(m, "LONGHOUSE", footprint_cells("2-strip", 2, 1), (2, 1))
    assert check_placement(m, "LONGHOUSE", "2-strip", 3, 1) is None  # overlaps itself at 3,1
    assert check_placement(m, "HUT", "single", 2, 1) == REASON_OCCUPIED  # another building: blocked
    assert building_anchor(m, "LONGHOUSE") == (2, 1)
    assert sorted(building_cells(m, "LONGHOUSE")) == [(2, 1), (3, 1)]


def test_spots_list_valid_anchors_and_reasons():
    spots = placement_spots(_two_lane_map(), "LONGHOUSE", "2-strip")
    assert [2, 1] in spots["anchors"]
    assert spots["reasons"]["6,1"] == REASON_OUTSIDE
    assert spots["reasons"]["5,0"] == REASON_OCCUPIED


def test_building_tiles_are_not_towers():
    assert "building" in NON_TOWER_TILE_TYPES


def test_building_tiles_block_pathfinding_and_make_no_towers():
    from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
    from gameserver.network.handlers.battle_task import _sync_battle_structures

    tiles = _corridor_map()
    tiles["2,0"] = {"type": "building", "iid": "HUT", "anchor": True}
    assert find_path_from_spawn_to_castle({k: v if isinstance(v, str) else v["type"] for k, v in tiles.items()}) is None

    class _Battle:
        structures: dict = {}
    assert _sync_battle_structures(_Battle(), tiles, {}) == []


# -- handlers -------------------------------------------------------------

@pytest.mark.asyncio
async def test_new_building_requires_position(svc):
    resp = await handle_new_item(_msg(iid="HUT"), 7)
    assert resp["success"] is False
    assert "Position required" in resp["error"]
    assert "HUT" not in _empire(svc).buildings
    assert _empire(svc).resources["gold"] == 100.0


@pytest.mark.asyncio
async def test_new_building_is_placed_and_charged(svc):
    resp = await handle_new_item(_msg(iid="LONGHOUSE", q=2, r=1), 7)
    assert resp["success"] is True
    empire = _empire(svc)
    assert building_anchor(empire.hex_map, "LONGHOUSE") == (2, 1)
    assert empire.hex_map["3,1"] == {"type": "building", "iid": "LONGHOUSE"}
    assert empire.build_queue == "LONGHOUSE"


@pytest.mark.asyncio
async def test_rejected_placement_costs_nothing(svc):
    resp = await handle_new_item(_msg(iid="HUT", q=0, r=0), 7)
    assert resp["success"] is False
    assert "occupied" in resp["error"]
    empire = _empire(svc)
    assert empire.resources["gold"] == 100.0
    assert "HUT" not in empire.buildings


@pytest.mark.asyncio
async def test_build_failure_leaves_map_untouched(svc):
    _empire(svc).resources["gold"] = 1.0  # HUT costs 10
    before = dict(_empire(svc).hex_map)
    resp = await handle_new_item(_msg(iid="HUT", q=2, r=1), 7)
    assert resp["success"] is False
    assert _empire(svc).hex_map == before


@pytest.mark.asyncio
async def test_resuming_a_paused_building_needs_no_position(svc):
    await handle_new_item(_msg(iid="LONGHOUSE", q=2, r=1), 7)
    await handle_new_item(_msg(iid="HUT", q=4, r=1), 7)  # pauses LONGHOUSE
    assert _empire(svc).build_queue == "HUT"
    resp = await handle_new_item(_msg(iid="LONGHOUSE"), 7)
    assert resp["success"] is True
    assert _empire(svc).build_queue == "LONGHOUSE"
    assert building_anchor(_empire(svc).hex_map, "LONGHOUSE") == (2, 1)


@pytest.mark.asyncio
async def test_move_building(svc):
    await handle_new_item(_msg(iid="LONGHOUSE", q=2, r=1), 7)
    gold = _empire(svc).resources["gold"]
    resp = await handle_building_move(_msg(iid="LONGHOUSE", q=3, r=1), 7)
    assert resp["success"] is True
    empire = _empire(svc)
    assert sorted(building_cells(empire.hex_map, "LONGHOUSE")) == [(3, 1), (4, 1)]
    assert empire.hex_map["2,1"] == "empty"
    assert empire.resources["gold"] == gold  # free


@pytest.mark.asyncio
async def test_move_rejects_invalid_target_and_unplaced(svc):
    resp = await handle_building_move(_msg(iid="LONGHOUSE", q=3, r=1), 7)
    assert resp["success"] is False  # not placed yet
    await handle_new_item(_msg(iid="LONGHOUSE", q=2, r=1), 7)
    resp = await handle_building_move(_msg(iid="LONGHOUSE", q=0, r=0), 7)
    assert resp["success"] is False
    assert building_anchor(_empire(svc).hex_map, "LONGHOUSE") == (2, 1)


@pytest.mark.asyncio
async def test_spots_endpoint(svc):
    resp = await handle_building_spots(_msg(iid="HALL"), 7)
    assert resp["success"] is True
    assert resp["footprint"] == [[0, 0], [1, 0], [0, 1]]
    assert resp["current"] is None
    assert [2, 0] in resp["anchors"]


@pytest.mark.asyncio
async def test_map_save_cannot_change_building_tiles(svc):
    await handle_new_item(_msg(iid="LONGHOUSE", q=2, r=1), 7)
    empire = _empire(svc)
    # A saved map needs an era base: it takes the castle's place
    for key, value in list(empire.hex_map.items()):
        if value == "castle":
            empire.hex_map[key] = {"type": "building", "iid": "BASE_STONE", "anchor": True}
    # Client sends the building tiles as plain "building" strings.
    tiles = {k: (v["type"] if isinstance(v, dict) else v) for k, v in empire.hex_map.items()}
    ok = await handle_map_save_request(MapSaveRequest(type="map_save_request", tiles=dict(tiles)), 7)
    assert ok["success"] is True
    assert empire.hex_map["2,1"] == {"type": "building", "iid": "LONGHOUSE", "anchor": True}

    removed = dict(tiles)
    removed["2,1"] = "empty"
    resp = await handle_map_save_request(MapSaveRequest(type="map_save_request", tiles=removed), 7)
    assert resp["success"] is False

    added = dict(tiles)
    added["1,1"] = "building"
    resp = await handle_map_save_request(MapSaveRequest(type="map_save_request", tiles=added), 7)
    assert resp["success"] is False


def test_reconcile_restores_stored_tile_data():
    old = {"1,0": {"type": "building", "iid": "HUT", "anchor": True}, "2,0": "empty"}
    new = {"1,0": "building", "2,0": "empty"}
    assert reconcile_building_tiles(old, new) is None
    assert new["1,0"] == {"type": "building", "iid": "HUT", "anchor": True}


def test_state_round_trip_keeps_building_tiles():
    from gameserver.persistence.state_load import _deserialize_editor_hex_map
    from gameserver.persistence.state_save import _serialize_editor_hex_map

    hex_map = {
        "0,0": "spawnpoint",
        "1,0": {"type": "building", "iid": "HUT", "anchor": True},
        "2,0": {"type": "building", "iid": "HUT"},
    }
    assert _deserialize_editor_hex_map(_serialize_editor_hex_map(hex_map)) == hex_map


# -- chains: builds_on -------------------------------------------------------

def _chain_empire(svc, *, hut=(2, 1), longhouse=None, hut_done=True):
    """HUT (single) at ``hut``, optionally LONGHOUSE (2-strip), both completed."""
    from gameserver.engine.building_placement import footprint_cells, place_building
    empire = _empire(svc)
    place_building(empire.hex_map, "HUT", [hut], hut)
    empire.buildings["HUT"] = 0.0 if hut_done else 5.0
    if longhouse:
        place_building(empire.hex_map, "LONGHOUSE", footprint_cells("2-strip", *longhouse), longhouse)
        empire.buildings["LONGHOUSE"] = 0.0
    return empire


def _preds(empire, iid, svc):
    from gameserver.engine.building_placement import placed_predecessors
    return placed_predecessors(empire.hex_map, svc.upgrade_provider.get(iid).builds_on, empire.buildings)


def test_successor_may_cover_its_predecessor_and_free_tiles(svc):
    empire = _chain_empire(svc)
    preds = _preds(empire, "MANOR", svc)
    assert preds == {"HUT"}
    # 2-strip anchored on the hut: hut tile + free tile east of it
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 2, 1, None, preds) is None
    # ... or the free tile west of it, hut at the east end
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 1, 1, None, preds) is None


def test_successor_must_be_built_on_its_predecessor(svc):
    empire = _chain_empire(svc)
    preds = _preds(empire, "MANOR", svc)
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 4, 1, None, preds) == "predecessor_required"


def test_successor_cannot_cover_other_buildings(svc):
    empire = _chain_empire(svc, longhouse=(3, 1))
    preds = _preds(empire, "MANOR", svc)  # only HUT is a predecessor of MANOR
    # hut (2,1) + longhouse tile (3,1): the longhouse is no predecessor
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 2, 1, None, preds) == REASON_OCCUPIED


def test_without_a_placed_completed_predecessor_nothing_is_valid(svc):
    from gameserver.engine.building_placement import remove_building
    empire = _chain_empire(svc, hut_done=False)
    assert _preds(empire, "MANOR", svc) == set()  # still under construction: cannot be built over yet
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 4, 1, None, set()) == "predecessor_required"
    assert check_placement(empire.hex_map, "MANOR", "2-strip", 2, 1, None, set()) == REASON_OCCUPIED
    assert placement_spots(empire.hex_map, "MANOR", "2-strip", None, set())["anchors"] == []
    # completed, but never placed: also nothing to build on
    remove_building(empire.hex_map, "HUT")
    empire.buildings["HUT"] = 0.0
    assert _preds(empire, "MANOR", svc) == set()
    assert placement_spots(empire.hex_map, "MANOR", "2-strip", None, set())["anchors"] == []


@pytest.mark.asyncio
async def test_unbuilt_predecessor_blocks_the_successor(svc):
    resp = await handle_new_item(_msg(iid="MANOR", q=4, r=1), 7)  # HUT was never built
    assert resp["success"] is False and "predecessor_required" in resp["error"]
    spots = await handle_building_spots(_msg(iid="MANOR"), 7)
    assert spots["anchors"] == [] and spots["builds_on"] == ["HUT"] and spots["on_top_of"] == []


@pytest.mark.asyncio
async def test_built_but_unplaced_building_can_be_placed_for_free(svc):
    empire = _empire(svc)
    empire.buildings["HUT"] = 0.0  # built before placement existed
    gold = empire.resources["gold"]
    resp = await handle_building_move(_msg(iid="HUT", q=2, r=1), 7)
    assert resp["success"] is True, resp
    assert building_anchor(empire.hex_map, "HUT") == (2, 1)
    assert empire.resources["gold"] == gold
    # the successor can now be built over it
    assert (await handle_new_item(_msg(iid="MANOR", q=2, r=1), 7))["success"] is True
    # never built: nothing to place
    resp = await handle_building_move(_msg(iid="LONGHOUSE", q=4, r=1), 7)
    assert resp["success"] is False


def test_several_predecessors_any_covered_one_is_enough(svc):
    empire = _chain_empire(svc, longhouse=(4, 1))
    preds = _preds(empire, "KEEP", svc)
    assert preds == {"HUT", "LONGHOUSE"}
    # 3-triangle anchored at (2,1): (2,1) hut, (3,1) free, (2,2) free -> only the hut
    assert check_placement(empire.hex_map, "KEEP", "3-triangle", 2, 1, None, preds) is None
    # anchored at (3,1): (3,1), (4,1) longhouse, (3,2) -> only the longhouse
    assert check_placement(empire.hex_map, "KEEP", "3-triangle", 3, 1, None, preds) is None
    # nowhere near a predecessor
    assert check_placement(empire.hex_map, "KEEP", "3-triangle", 0, 1, None, preds) == "predecessor_required"


@pytest.mark.asyncio
async def test_building_over_a_predecessor_removes_it_from_the_map(svc):
    empire = _chain_empire(svc, longhouse=(4, 1))
    resp = await handle_new_item(_msg(iid="KEEP", q=3, r=1), 7)  # covers (3,1) free, (4,1) longhouse, (3,2) free
    assert resp["success"] is True, resp
    assert building_anchor(empire.hex_map, "KEEP") == (3, 1)
    assert building_cells(empire.hex_map, "LONGHOUSE") == []  # built over, also its (5,1) tile
    assert empire.hex_map["5,1"] == "empty"
    assert building_anchor(empire.hex_map, "HUT") == (2, 1)  # not covered: stays
    assert "LONGHOUSE" in empire.buildings  # built over: still a finished building, only gone from the map
    assert "KEEP" in empire.buildings and "HUT" in empire.buildings


@pytest.mark.asyncio
async def test_spots_report_predecessors_and_move_ignores_the_chain(svc):
    _chain_empire(svc)
    resp = await handle_building_spots(_msg(iid="MANOR"), 7)
    assert resp["on_top_of"] == ["HUT"]
    assert [2, 1] in resp["anchors"] and [4, 1] not in resp["anchors"]
    assert resp["reasons"]["4,1"] == "predecessor_required"

    assert (await handle_new_item(_msg(iid="MANOR", q=2, r=1), 7))["success"] is True
    # placed now: moving anywhere free is fine, no predecessor needed
    resp = await handle_building_spots(_msg(iid="MANOR"), 7)
    assert resp["on_top_of"] == [] and resp["current"] == [2, 1]
    assert [4, 1] in resp["anchors"]
    assert (await handle_building_move(_msg(iid="MANOR", q=4, r=1), 7))["success"] is True


@pytest.mark.asyncio
async def test_rejected_chain_placement_costs_nothing(svc):
    empire = _chain_empire(svc)
    resp = await handle_new_item(_msg(iid="MANOR", q=4, r=1), 7)
    assert resp["success"] is False and "predecessor_required" in resp["error"]
    assert "MANOR" not in empire.buildings


def test_built_over_lists_started_successors_predecessors():
    from gameserver.engine.building_placement import built_over
    items = {i.iid: i for i in _items()}
    assert built_over({"INIT": 0.0, "HUT": 0.0}, items) == set()
    assert built_over({"HUT": 0.0, "MANOR": 5.0}, items) == {"HUT"}  # a started successor is enough
    assert built_over({"HUT": 0.0, "LONGHOUSE": 0.0, "KEEP": 0.0}, items) == {"HUT", "LONGHOUSE"}


@pytest.mark.asyncio
async def test_built_over_building_cannot_be_placed_again(svc):
    from gameserver.network.handlers import handle_building_spots
    empire = _empire(svc)
    empire.buildings.update({"HUT": 0.0, "MANOR": 0.0})  # HUT was built over and is gone from the map
    resp = await handle_building_move(_msg(iid="HUT", q=2, r=1), 7)
    assert resp["success"] is False and "built over" in resp["error"]
    assert building_anchor(empire.hex_map, "HUT") is None
    spots = await handle_building_spots(_msg(iid="HUT"), 7)
    assert spots["success"] is False


# -- Buying the missing tiles together with the building --------------------

@pytest.mark.asyncio
async def test_spots_list_purchases_with_the_total_cost(svc):
    empire = _empire(svc)
    resp = await handle_building_spots(_msg(iid="HUT"), 7)
    entry = resp["purchases"]["7,1"]
    count = sum(1 for v in empire.hex_map.values() if v != "void")
    price = svc.empire_service.tile_price_for(empire, count + 1)
    assert entry["tiles"] == [[7, 1]]
    assert entry["tile_cost"] == pytest.approx(price, abs=0.01)
    assert entry["item_cost"] == 10.0
    assert entry["total_cost"] == pytest.approx(price + 10.0, abs=0.01)
    assert [7, 1] not in resp["anchors"]
    assert "9,1" not in resp["purchases"]  # not adjacent to the territory
    tower = await handle_tower_spots(_msg(iid="ARROW"), 7)
    assert tower["purchases"]["7,1"]["item_cost"] == 5.0


@pytest.mark.asyncio
async def test_purchases_cover_several_tiles_in_buying_order(svc):
    empire = _empire(svc)
    resp = await handle_building_spots(_msg(iid="LONGHOUSE"), 7)
    assert resp["purchases"]["6,1"]["tiles"] == [[7, 1]]
    entry = resp["purchases"]["7,1"]
    assert entry["tiles"] == [[7, 1], [8, 1]]
    count = sum(1 for v in empire.hex_map.values() if v != "void")
    prices = [svc.empire_service.tile_price_for(empire, count + i) for i in (1, 2)]
    assert entry["tile_cost"] == pytest.approx(sum(prices), abs=0.01)


@pytest.mark.asyncio
async def test_build_buys_the_missing_tiles(svc):
    empire = _empire(svc)
    empire.resources["gold"] = 100000.0
    total = (await handle_building_spots(_msg(iid="HUT"), 7))["purchases"]["7,1"]["total_cost"]
    resp = await handle_new_item(_msg(iid="HUT", q=7, r=1), 7)  # only when asked to
    assert resp["success"] is False and REASON_OUTSIDE in resp["error"]
    resp = await handle_new_item(_msg(iid="HUT", q=7, r=1, buy_tiles=True), 7)
    assert resp["success"] is True, resp
    assert empire.hex_map["7,1"] == {"type": "building", "iid": "HUT", "anchor": True}
    assert empire.resources["gold"] == pytest.approx(100000.0 - total, abs=0.02)
    assert svc.empire_service.world_tile_owner()[(7, 1)] == 7


@pytest.mark.asyncio
async def test_build_with_purchase_is_all_or_nothing(svc):
    empire = _empire(svc)
    total = (await handle_building_spots(_msg(iid="HUT"), 7))["purchases"]["7,1"]["total_cost"]
    empire.resources["gold"] = total - 1.0  # enough for either one, not for both
    resp = await handle_new_item(_msg(iid="HUT", q=7, r=1, buy_tiles=True), 7)
    assert resp["success"] is False and "Not enough gold" in resp["error"]
    empire.resources["gold"] = 100000.0
    resp = await handle_new_item(_msg(iid="MANOR", q=7, r=1, buy_tiles=True), 7)  # HUT is missing
    assert resp["success"] is False
    assert empire.resources["gold"] == 100000.0
    assert empire.hex_map["7,1"] == "void"


@pytest.mark.asyncio
async def test_tiles_of_other_empires_and_water_are_no_purchases(svc):
    from types import SimpleNamespace
    svc.empire_service.register(Empire(uid=8, name="Other", hex_map={"7,1": "empty"}))
    assert "7,1" not in (await handle_building_spots(_msg(iid="HUT"), 7))["purchases"]
    svc.terrain = SimpleNamespace(
        type_at=lambda q, r: "lake" if (q, r) == (7, 0) else "grass",
        bridge_tile=lambda q, r: "bridge_0" if (q, r) == (7, 2) else None,
        is_slope=lambda q, r: (q, r) == (0, 3), price_factor=lambda kind: 1.0,
    )
    purchases = (await handle_building_spots(_msg(iid="HUT"), 7))["purchases"]
    assert not {"7,0", "7,1", "7,2", "0,3"} & set(purchases)
    assert "1,3" in purchases


# -- towers -----------------------------------------------------------------

def test_tower_spots_keep_the_path_open():
    # Corridor: the only lane runs through (1,0)..(3,0), so every tile on it is
    # off limits for a tower — including the tile the tower stands on now.
    tiles = _corridor_map()
    tiles["2,0"] = "ARROW"
    spots = tower_spots(tiles, 2, 0)
    assert spots["anchors"] == []
    assert spots["reasons"]["1,0"] == REASON_PATH_BLOCKED
    assert spots["reasons"]["2,0"] == REASON_PATH_BLOCKED


def test_tower_may_move_to_a_free_tile_next_to_the_battle_path():
    tiles = _two_lane_map()
    tiles["2,1"] = "ARROW"
    spots = tower_spots(tiles, 2, 1, {(2, 0)})
    assert [2, 2] in spots["anchors"]
    assert spots["reasons"]["2,0"] == REASON_BATTLE_PATH


@pytest.mark.asyncio
async def test_move_tower_keeps_its_target_mode(svc):
    empire = _empire(svc)
    empire.hex_map["2,1"] = {"type": "ARROW", "select": "last"}
    resp = await handle_tower_move(_msg(from_q=2, from_r=1, q=3, r=1), 7)
    assert resp["success"] is True
    assert empire.hex_map["2,1"] == "empty"
    assert empire.hex_map["3,1"] == {"type": "ARROW", "select": "last"}
    assert empire.resources["gold"] == 100.0  # free of charge


@pytest.mark.asyncio
async def test_move_tower_rejects_invalid_targets(svc):
    empire = _empire(svc)
    empire.hex_map["2,1"] = "ARROW"
    resp = await handle_tower_move(_msg(from_q=2, from_r=1, q=7, r=1), 7)  # void tile
    assert resp["success"] is False
    assert "outside_territory" in resp["error"]
    resp = await handle_tower_move(_msg(from_q=2, from_r=1, q=0, r=0), 7)  # spawnpoint
    assert resp["success"] is False
    resp = await handle_tower_move(_msg(from_q=2, from_r=0, q=3, r=0), 7)  # no tower there
    assert resp["success"] is False
    assert empire.hex_map["2,1"] == "ARROW"


@pytest.mark.asyncio
async def test_new_tower_spots_list_every_free_tile(svc):
    empire = _empire(svc)
    resp = await handle_tower_spots(_msg(iid="ARROW"), 7)
    assert resp["success"] is True
    assert resp["current"] is None
    assert [2, 1] in resp["anchors"]
    assert resp["reasons"]["0,0"] == REASON_OCCUPIED  # the spawnpoint
    resp = await handle_tower_spots(_msg(iid="HUT"), 7)  # a building is no tower
    assert resp["success"] is False
    assert empire.hex_map["2,1"] == "empty"


@pytest.mark.asyncio
async def test_tower_spots_reject_tiles_without_a_tower(svc):
    resp = await handle_tower_spots(_msg(q=2, r=1), 7)
    assert resp["success"] is False
    empire = _empire(svc)
    empire.hex_map["2,1"] = "ARROW"
    resp = await handle_tower_spots(_msg(q=2, r=1), 7)
    assert resp["success"] is True
    assert resp["current"] == [2, 1]
    assert [2, 1] in resp["anchors"]


# -- Swaps: moving onto something with exactly the same footprint ----------


def _swap_map() -> dict:
    tiles = _two_lane_map()
    tiles["1,2"] = {"type": "building", "iid": "HUT", "anchor": True}
    tiles["3,2"] = "ARROW"
    tiles["4,2"] = {"type": "building", "iid": "LONGHOUSE", "anchor": True}
    tiles["5,2"] = {"type": "building", "iid": "LONGHOUSE"}
    return tiles


def test_swap_target_needs_exactly_the_same_tiles():
    tiles = _swap_map()
    assert swap_target(tiles, "single", (1, 2), 3, 2) == "ARROW"
    assert swap_target(tiles, "single", (3, 2), 1, 2) == "HUT"
    assert swap_target(tiles, "single", (1, 2), 4, 2) is None  # part of a larger building
    assert swap_target(tiles, "single", (1, 2), 0, 0) is None  # spawnpoint
    assert swap_target(tiles, "single", (1, 2), 2, 2) is None  # free tile
    assert swap_target(tiles, "single", (1, 2), 3, 2, {(3, 2)}) is None  # battle path


def test_swap_tiles_exchanges_anchor_flags_with_the_buildings():
    tiles = _swap_map()
    swap_tiles(tiles, "single", (1, 2), (3, 2))
    assert tiles["1,2"] == "ARROW"
    assert building_anchor(tiles, "HUT") == (3, 2)


def test_spots_of_a_move_offer_swaps():
    tiles = _swap_map()
    spots = add_swaps(placement_spots(tiles, "HUT", "single"), tiles, "single", (1, 2))
    assert spots["swaps"] == {"3,2": "ARROW"}
    assert [3, 2] in spots["anchors"]
    assert "3,2" not in spots["reasons"]


@pytest.mark.asyncio
async def test_move_building_onto_tower_swaps_both_ways(svc):
    empire = _empire(svc)
    await handle_new_item(_msg(iid="HUT", q=1, r=2), 7)
    empire.hex_map["3,2"] = "ARROW"
    spots = await handle_building_spots(_msg(iid="HUT"), 7)
    assert spots["swaps"] == {"3,2": "ARROW"}

    resp = await handle_building_move(_msg(iid="HUT", q=3, r=2), 7)
    assert resp["success"] is True, resp
    assert empire.hex_map["1,2"] == "ARROW"
    assert building_anchor(empire.hex_map, "HUT") == (3, 2)

    spots = await handle_tower_spots(_msg(q=1, r=2), 7)
    assert spots["swaps"] == {"3,2": "HUT"}
    resp = await handle_tower_move(_msg(from_q=1, from_r=2, q=3, r=2), 7)
    assert resp["success"] is True, resp
    assert empire.hex_map["3,2"] == "ARROW"
    assert building_anchor(empire.hex_map, "HUT") == (1, 2)


@pytest.mark.asyncio
async def test_move_onto_a_different_footprint_is_rejected(svc):
    await handle_new_item(_msg(iid="HUT", q=1, r=2), 7)
    await handle_new_item(_msg(iid="LONGHOUSE", q=4, r=2), 7)
    resp = await handle_building_move(_msg(iid="HUT", q=4, r=2), 7)
    assert resp["success"] is False and "occupied" in resp["error"]


# -- swaps with the spawnpoint and the era base ---------------------------

async def test_spawnpoint_swaps_with_a_tower(svc):
    tiles = _empire(svc).hex_map
    tiles["2,1"] = "ARROW"
    spots = await handle_tower_spots(_msg(q=0, r=0), 7)
    assert spots["swaps"] == {"2,1": "ARROW", "6,0": "castle"}
    resp = await handle_tower_move(_msg(from_q=0, from_r=0, q=2, r=1), 7)
    assert resp["success"] is True
    assert (tiles["2,1"], tiles["0,0"]) == ("spawnpoint", "ARROW")


async def test_spawnpoint_move_keeps_the_path_open(svc):
    empire = _empire(svc)
    empire.hex_map = _corridor_map()
    empire.hex_map["-1,0"] = "ARROW"  # dead end: the swap would wall the spawnpoint in
    spots = await handle_tower_spots(_msg(q=0, r=0), 7)
    assert spots["reasons"]["-1,0"] == REASON_PATH_BLOCKED
    resp = await handle_tower_move(_msg(from_q=0, from_r=0, q=-1, r=0), 7)
    assert resp["success"] is False
    assert empire.hex_map["0,0"] == "spawnpoint"


def test_era_base_swaps_with_smaller_buildings():
    m = _two_lane_map()
    place_building(m, "BASE_BRONZE", [(1, 1), (2, 1)], (1, 1))
    place_building(m, "HUT", [(3, 2)], (3, 2))
    m["4,2"] = "ARROW"
    assert swap_target(m, "2-strip", (1, 1), 3, 2) == "HUT,ARROW"
    swap_tiles(m, "2-strip", (1, 1), (3, 2))
    assert (m["1,1"]["iid"], m["2,1"], m["3,2"]["iid"]) == ("HUT", "ARROW", "BASE_BRONZE")


def test_era_base_does_not_cut_a_larger_building():
    m = _two_lane_map()
    place_building(m, "BASE_STONE", [(1, 1)], (1, 1))
    place_building(m, "LONGHOUSE", [(3, 2), (4, 2)], (3, 2))
    assert swap_target(m, "single", (1, 1), 3, 2) is None


@pytest.mark.parametrize("cells", [[(1, 1)], [(1, 1), (2, 1)]])
def test_era_base_swaps_with_the_spawnpoint(cells):
    m = _two_lane_map()
    del m["6,0"]
    iid, footprint = ("BASE_STONE", "single") if len(cells) == 1 else ("BASE_BRONZE", "2-strip")
    place_building(m, iid, cells, cells[0])
    assert swap_target(m, footprint, cells[0], 0, 0) == "spawnpoint"
    swap_tiles(m, footprint, cells[0], (0, 0))
    assert m["1,1"] == "spawnpoint" and m["0,0"]["iid"] == iid


async def test_spawnpoint_swaps_with_a_castle_tile(svc):
    tiles = _empire(svc).hex_map
    resp = await handle_tower_move(_msg(from_q=0, from_r=0, q=6, r=0), 7)
    assert resp["success"] is True
    assert (tiles["0,0"], tiles["6,0"]) == ("castle", "spawnpoint")


# -- waterside buildings (harbor) -------------------------------------------


@pytest.fixture
def harbor_svc(svc, tmp_path):
    """A harbor in the catalog and a lake on (3,3): it borders (3,2) and (4,2)."""
    from types import SimpleNamespace

    from gameserver.engine.terrain import TerrainService
    harbor = ItemDetails(
        iid="HARBOR", name="Harbor", item_type=ItemType.BUILDING, effort=20, costs={"gold": 10.0},
        requirements=["INIT"], effects={}, footprint="single", waterside=True)
    svc.upgrade_provider.load([*_items(), harbor])
    svc.terrain = TerrainService(tmp_path, lambda: SimpleNamespace(terrain={}))
    svc.terrain._tiles = {(3, 3): {"q": 3, "r": 3, "type": "lake"}}
    return svc


async def test_harbor_needs_water_next_to_it(harbor_svc):
    empire = _empire(harbor_svc)
    spots = await handle_building_spots(_msg(iid="HARBOR"), 7)
    assert sorted(spots["anchors"]) == [[3, 2], [4, 2]]
    assert spots["reasons"]["1,2"] == REASON_WATER
    assert [1, 2] in (await handle_building_spots(_msg(iid="HUT"), 7))["anchors"]

    resp = await handle_new_item(_msg(iid="HARBOR", q=1, r=2), 7)
    assert resp["success"] is False and REASON_WATER in resp["error"]
    assert empire.resources["gold"] == 100.0 and empire.hex_map["1,2"] == "empty"
    resp = await handle_new_item(_msg(iid="HARBOR", q=3, r=2), 7)
    assert resp["success"] is True, resp

    resp = await handle_building_move(_msg(iid="HARBOR", q=1, r=2), 7)
    assert resp["success"] is False and REASON_WATER in resp["error"]
    resp = await handle_building_move(_msg(iid="HARBOR", q=4, r=2), 7)
    assert resp["success"] is True, resp


async def test_harbor_purchases_only_list_tiles_at_the_water(harbor_svc):
    purchases = (await handle_building_spots(_msg(iid="HARBOR"), 7))["purchases"]
    assert "2,3" in purchases  # next to the lake
    assert "0,3" not in purchases and "7,1" not in purchases
    _empire(harbor_svc).resources["gold"] = 100000.0
    resp = await handle_new_item(_msg(iid="HARBOR", q=7, r=1, buy_tiles=True), 7)
    assert resp["success"] is False
    assert _empire(harbor_svc).hex_map["7,1"] == "void"


async def test_swaps_do_not_take_the_harbor_off_the_water(harbor_svc):
    tiles = _empire(harbor_svc).hex_map
    place_building(tiles, "HARBOR", [(3, 2)], (3, 2))
    _empire(harbor_svc).buildings["HARBOR"] = 0.0
    tiles["1,2"] = tiles["4,2"] = "ARROW"
    assert (await handle_building_spots(_msg(iid="HARBOR"), 7))["swaps"] == {"4,2": "ARROW"}
    assert "3,2" not in (await handle_tower_spots(_msg(q=1, r=2), 7))["swaps"]
    assert (await handle_tower_spots(_msg(q=4, r=2), 7))["swaps"]["3,2"] == "HARBOR"
    resp = await handle_tower_move(_msg(from_q=1, from_r=2, q=3, r=2), 7)
    assert resp["success"] is False
    # the spawnpoint is not at the water either
    assert "3,2" not in (await handle_tower_spots(_msg(q=0, r=0), 7))["swaps"]
    resp = await handle_tower_move(_msg(from_q=0, from_r=0, q=3, r=2), 7)
    assert resp["success"] is False
    assert building_anchor(tiles, "HARBOR") == (3, 2)


async def test_harbor_is_not_built_on_a_slope(harbor_svc):
    from gameserver.engine.building_placement import REASON_SLOPE
    tiles = _empire(harbor_svc).hex_map
    # Buildable slopes: closed to the harbor only
    harbor_svc.terrain._all_slopes = {(4, 2)}
    spots = await handle_building_spots(_msg(iid="HARBOR"), 7)
    assert spots["anchors"] == [[3, 2]]
    assert (spots["reasons"]["4,2"], spots["reasons"]["1,2"]) == (REASON_SLOPE, REASON_WATER)
    assert [4, 2] in (await handle_building_spots(_msg(iid="HUT"), 7))["anchors"]
    resp = await handle_new_item(_msg(iid="HARBOR", q=4, r=2), 7)
    assert resp["success"] is False and REASON_SLOPE in resp["error"]
    # Neither by moving nor by a swap
    place_building(tiles, "HARBOR", [(3, 2)], (3, 2))
    _empire(harbor_svc).buildings["HARBOR"] = 0.0
    resp = await handle_building_move(_msg(iid="HARBOR", q=4, r=2), 7)
    assert resp["success"] is False and REASON_SLOPE in resp["error"]
    tiles["4,2"] = "ARROW"
    assert "3,2" not in (await handle_tower_spots(_msg(q=4, r=2), 7))["swaps"]


async def test_harbor_stands_anywhere_in_a_world_without_terrain(harbor_svc):
    harbor_svc.terrain._tiles = {}
    assert [1, 2] in (await handle_building_spots(_msg(iid="HARBOR"), 7))["anchors"]
    harbor_svc.terrain = None
    assert [1, 2] in (await handle_building_spots(_msg(iid="HARBOR"), 7))["anchors"]


# -- tower move lock during battles -----------------------------------------

def _battle(svc, monkeypatch, empire):
    """A running battle of the empire's defender with its towers synced in."""
    from gameserver.models.battle import BattleState
    from gameserver.network.handlers import _core
    from gameserver.network.handlers.battle_task import _sync_battle_structures

    battle = BattleState(bid=1, defender=empire)
    _sync_battle_structures(battle, empire.hex_map, svc.upgrade_provider.items)
    monkeypatch.setitem(_core._active_battles, 7, battle)
    return battle


@pytest.mark.asyncio
async def test_moved_tower_is_locked_for_ten_seconds_of_battle(svc, monkeypatch):
    empire = _empire(svc)
    empire.hex_map["2,1"] = "ARROW"
    battle = _battle(svc, monkeypatch, empire)
    assert (await handle_tower_move(_msg(from_q=2, from_r=1, q=3, r=1), 7))["success"] is True

    battle.elapsed_ms = 9_500
    resp = await handle_tower_move(_msg(from_q=3, from_r=1, q=2, r=1), 7)
    assert resp["success"] is False
    assert "again in 1 s" in resp["error"]
    assert (await handle_tower_spots(_msg(q=3, r=1), 7))["error"] == resp["error"]
    assert empire.hex_map["3,1"] == "ARROW"

    battle.elapsed_ms = 10_000
    assert (await handle_tower_move(_msg(from_q=3, from_r=1, q=2, r=1), 7))["success"] is True


@pytest.mark.asyncio
async def test_swaps_lock_and_respect_locked_towers(svc, monkeypatch):
    empire = _empire(svc)
    await handle_new_item(_msg(iid="HUT", q=1, r=2), 7)
    empire.hex_map["3,2"] = "ARROW"
    empire.hex_map["2,1"] = "ARROW"
    _battle(svc, monkeypatch, empire)

    # moving the building onto the tower moves the tower, which locks it
    assert (await handle_building_move(_msg(iid="HUT", q=3, r=2), 7))["success"] is True
    resp = await handle_building_move(_msg(iid="HUT", q=1, r=2), 7)
    assert resp["success"] is False
    assert "just moved" in resp["error"]
    # nor can another tower push it away
    resp = await handle_tower_move(_msg(from_q=2, from_r=1, q=1, r=2), 7)
    assert resp["success"] is False
    assert "just moved" in resp["error"]
    assert empire.hex_map["1,2"] == "ARROW"


@pytest.mark.asyncio
async def test_no_move_lock_without_a_battle(svc):
    empire = _empire(svc)
    empire.hex_map["2,1"] = "ARROW"
    assert (await handle_tower_move(_msg(from_q=2, from_r=1, q=3, r=1), 7))["success"] is True
    assert (await handle_tower_move(_msg(from_q=3, from_r=1, q=2, r=1), 7))["success"] is True
