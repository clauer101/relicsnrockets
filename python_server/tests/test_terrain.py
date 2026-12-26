"""Season terrain: generation, rules, bridges and spawn positions."""

from __future__ import annotations

import glob
import os
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from gameserver.engine.building_placement import check_placement
from gameserver.engine.empire_service import EmpireService
from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
from gameserver.engine.terrain import GENERATOR_PARAMS, TerrainService, replace_terrain_params
from gameserver.models.empire import Empire
from gameserver.models.tile_types import paid_tile_count
from gameserver.network.handlers.auth import find_spawn_position
from gameserver.network.handlers.economy import _terrain_save_error

GAME_YAML = Path(__file__).resolve().parents[1] / "config" / "game.yaml"


def _node() -> str | None:
    found = sorted(glob.glob(os.path.expanduser("~/.nvm/versions/node/*/bin/node")))
    return os.environ.get("NODE_BINARY") or shutil.which("node") or (found[-1] if found else None)


def _config(**terrain: object) -> SimpleNamespace:
    base = yaml.safe_load(GAME_YAML.read_text())["terrain"]
    return SimpleNamespace(terrain={**base, **terrain}, empire_spawn_spacing=11)


def _service(tmp_path: Path, cfg: SimpleNamespace | None = None) -> TerrainService:
    cfg = cfg or _config()
    return TerrainService(tmp_path, lambda: cfg)


def _with_tiles(service: TerrainService, *tiles: dict[str, object]) -> TerrainService:
    service._adopt({"params": {"spawnSpacing": 11, "spawnClear": 3}, "tiles": list(tiles)})
    return service


@pytest.fixture
def node(monkeypatch: pytest.MonkeyPatch) -> None:
    binary = _node()
    if binary is None:
        pytest.skip("node is not installed")
    monkeypatch.setenv("NODE_BINARY", binary)


def test_generate_store_and_reload(tmp_path: Path, node: None) -> None:
    service = _service(tmp_path)
    assert service.new_season_map(2, seed=3)
    assert (tmp_path / "terrain" / "season_map.json").exists()
    assert (tmp_path / "terrain" / "season_2_archive.json").exists()
    reloaded = _service(tmp_path)
    assert reloaded.load()
    assert reloaded.client_data() == service.client_data()
    assert reloaded.client_data()["tiles"]
    assert reloaded.type_at(0, 0) == "grass"


def test_map_keeps_its_spacing_when_config_changes(tmp_path: Path, node: None) -> None:
    cfg = _config()
    service = _service(tmp_path, cfg)
    service.new_season_map(2, seed=3)
    cfg.empire_spawn_spacing = 17
    cfg.terrain["generator"] = {**cfg.terrain["generator"], "spawnClear": 5}
    assert (service.spawn_spacing, service.spawn_clear) == (11, 3)


def test_failed_generation_leaves_grass(tmp_path: Path, node: None) -> None:
    service = _service(tmp_path, _config(generator={"noSuchParameter": 1}))
    assert not service.new_season_map(2)
    assert service.client_data() == {"tiles": []}


def test_without_map_file(tmp_path: Path) -> None:
    service = _service(tmp_path)
    assert not service.load()
    assert service.type_at(5, 5) == "grass"
    assert (service.spawn_spacing, service.spawn_clear) == (11, 3)


@pytest.mark.parametrize(("variant", "rot", "tile"), [
    ("bridge_a", 0, "bridge_1"), ("bridge_a", 2, "bridge_0"), ("bridge_b", 0, "bridge_2"), ("bridge_b", 1, "bridge_0"),
])
def test_bridge_tile_type(tmp_path: Path, variant: str, rot: int, tile: str) -> None:
    service = _with_tiles(_service(tmp_path), {"q": 1, "r": 0, "type": "bridge", "variant": variant, "rot": rot})
    assert service.bridge_tile(1, 0) == tile


def test_bridge_only_connects_its_deck_ends() -> None:
    across = {"0,0": "spawnpoint", "1,0": "bridge_0", "2,0": "castle"}
    assert find_path_from_spawn_to_castle(across) is not None
    sideways = {"0,0": "spawnpoint", "1,0": "bridge_1", "2,0": "castle"}
    assert find_path_from_spawn_to_castle(sideways) is None


def test_bridges_do_not_raise_the_tile_price() -> None:
    assert paid_tile_count({"0,0": "empty", "1,0": "bridge_0", "2,0": "void"}) == 1


def test_map_save_cannot_claim_or_change_terrain(tmp_path: Path) -> None:
    terrain = _with_tiles(
        _service(tmp_path), {"q": 1, "r": 0, "type": "rock"}, {"q": 2, "r": 0, "type": "forest"},
    )
    svc = SimpleNamespace(terrain=terrain)
    old = {"0,0": "empty", "3,0": "bridge_0"}
    assert _terrain_save_error(svc, old, dict(old)) is None
    assert _terrain_save_error(svc, old, {**old, "0,1": "empty"}) is None
    for tiles in ({**old, "1,0": "empty"}, {**old, "2,0": "empty"}, {**old, "3,0": "empty"},
                  {**old, "0,1": "bridge_0"}, {"0,0": "empty"}):
        assert _terrain_save_error(svc, old, tiles) is not None


def test_spawn_positions_spiral_and_skip_occupied_clearings(tmp_path: Path) -> None:
    empires = EmpireService.__new__(EmpireService)
    empires._empires = {}
    empires._tile_index_dirty = True
    empires._world_tile_owner = None
    svc = SimpleNamespace(terrain=_service(tmp_path), empire_service=empires)
    assert find_spawn_position(svc) == (0, 0, 0)

    def add(uid: int, *keys: str) -> None:
        empires._empires[uid] = Empire(uid=uid, name=str(uid), hex_map={k: "empty" for k in keys})
        empires.invalidate_tile_index()

    add(10, "0,0")
    index, q, r = find_spawn_position(svc)
    assert (index, q, r) == (1, -11, 11)
    # A foreign empire grew into the next clearing (radius 3): skip that position
    add(11, f"{q + 3},{r}")
    assert find_spawn_position(svc)[0] == 2
    # Outside the clearing it does not block
    empires._empires.pop(11)
    add(12, f"{q + 4},{r}")
    assert find_spawn_position(svc)[0] == 1


def test_saving_parameters_keeps_comments() -> None:
    text = GAME_YAML.read_text()
    params = {name: 1.0 for name in GENERATOR_PARAMS} | {"radius": 80.0, "spawnClear": 4.0, "meander": 0.25}
    new = replace_terrain_params(text, "generator", params)
    data = yaml.safe_load(new)
    assert data["terrain"]["generator"] == params
    assert data["terrain"]["map_file"] == "terrain/season_map.json"
    assert new.count("#") == text.count("#")
    assert {k: v for k, v in data.items() if k != "terrain"} == \
        {k: v for k, v in yaml.safe_load(text).items() if k != "terrain"}
    with pytest.raises(ValueError):
        replace_terrain_params(text, "generator", {"seed": 1.0})

    height = {"amplitude": 1.2, "wavelength": 12.0, "spacing": 5.0, "shore": 2.5}
    new = replace_terrain_params(text, "height", height)
    data = yaml.safe_load(new)
    assert data["terrain"]["height"] == height
    assert data["terrain"]["generator"] == yaml.safe_load(text)["terrain"]["generator"]
    assert new.count("#") == text.count("#")
    with pytest.raises(ValueError):
        replace_terrain_params(text, "height", {"spacing": 1.0})


def test_price_factors(tmp_path: Path) -> None:
    service = _service(tmp_path, _config(forest_price_factor=1.5, field_price_factor=2.0))
    assert [service.price_factor(t) for t in ("forest", "field", "grass", "bridge")] == [1.5, 2.0, 1.0, 1.0]


def test_height_profile_is_frozen_with_the_map(tmp_path: Path, node: None) -> None:
    cfg = _config(height={"amplitude": 1.5, "wavelength": 9, "spacing": 4, "shore": 2})
    service = _service(tmp_path, cfg)
    assert service.new_season_map(2, seed=3)
    cfg.terrain["height"] = {"amplitude": 0.1}
    reloaded = _service(tmp_path, cfg)
    assert reloaded.load()
    data = reloaded.client_data()
    assert data["height"] == {"amplitude": 1.5, "wavelength": 9, "spacing": 4, "shore": 2}
    assert isinstance(data["seed"], int)


def test_map_without_height_profile_stays_flat(tmp_path: Path) -> None:
    assert "height" not in _with_tiles(_service(tmp_path)).client_data()


def test_terraces_are_frozen_with_the_map(tmp_path: Path, node: None) -> None:
    height = {"style": "terraces", "amplitude": 2.0, "wavelength": 9, "spacing": 4, "shore": 2}
    cfg = _config(height=height, slopes_buildable=False)
    service = _service(tmp_path, cfg)
    assert service.new_season_map(1, seed=5)
    terraces = service.client_data()["terraces"]
    q, r = terraces["slopes"][0]
    assert service.is_slope(q, r) and not service.is_slope(0, 0)
    reloaded = _service(tmp_path, cfg)
    assert reloaded.load() and reloaded.is_slope(q, r)
    cfg.terrain["slopes_buildable"] = True  # applies from the next wipe only
    assert reloaded.load() and reloaded.is_slope(q, r)
    assert service.new_season_map(2, seed=5)
    assert not service.is_slope(q, r) and service.client_data()["slopes_buildable"]


def test_slopes_are_walkable_but_nothing_stands_on_them() -> None:
    hex_map = {"0,0": "castle", "1,0": "slope", "2,0": "spawnpoint"}
    assert find_path_from_spawn_to_castle(hex_map) is not None
    assert check_placement(hex_map, "BANK", "single", 1, 0) is not None


def test_map_save_cannot_add_or_remove_slopes(tmp_path: Path) -> None:
    svc = SimpleNamespace(terrain=_service(tmp_path))
    svc.terrain._adopt({"params": {}, "tiles": [], "slopes_buildable": False, "terraces": {"levels": [[1, 0, 1]], "slopes": [[1, 0]]}})
    assert _terrain_save_error(svc, {"1,0": "slope"}, {"1,0": "slope"}) is None
    assert _terrain_save_error(svc, {"1,0": "slope"}, {"1,0": "empty"})
    assert _terrain_save_error(svc, {"0,0": "empty"}, {"0,0": "slope"})
    assert _terrain_save_error(svc, {"1,0": "void"}, {"1,0": "empty"})


def test_every_slope_counts_for_a_harbor(tmp_path: Path) -> None:
    service = _service(tmp_path)
    data = {"params": {}, "tiles": [], "terraces": {"levels": [], "slopes": [[1, 0]]}}
    for buildable in (True, False):
        service._adopt({**data, "slopes_buildable": buildable})
        assert service.on_slope([(0, 0), (1, 0)]) and not service.on_slope([(0, 0)])
        assert service.is_slope(1, 0) is not buildable
    service._adopt(None)
    assert not service.on_slope([(1, 0)])


def test_only_lakes_and_rivers_are_water_for_a_harbor(tmp_path: Path) -> None:
    service = _with_tiles(
        _service(tmp_path), {"q": 0, "r": 0, "type": "river"}, {"q": 5, "r": 0, "type": "bridge"},
        {"q": 9, "r": 0, "type": "rock"})
    assert service.at_water([(1, 0)]) and service.at_water([(-1, 1)])
    assert service.at_water([(3, 0), (1, 0)])  # one tile at the water is enough
    assert not service.at_water([(2, 0)])
    assert not service.at_water([(6, 0)]) and not service.at_water([(10, 0)])
    assert _service(tmp_path).at_water([(50, 50)])  # world without terrain


def test_the_harbor_chain_of_the_game_is_waterside() -> None:
    from gameserver.loaders.item_loader import load_items
    items = {i.iid: i for i in load_items(str(Path(__file__).parents[1] / "config"))}
    chain = ["HARBOR", "TOLL_HARBOR", "SHIPYARD", "STEAMSHIP_DOCKS", "CONTAINER_PORT"]
    assert [iid for iid, i in items.items() if i.waterside] == chain
    assert [items[iid].footprint for iid in chain] == ["single", "2-strip", "2-strip", "3-strip", "3-strip"]
    assert [items[iid].builds_on for iid in chain[1:]] == [[iid] for iid in chain[:-1]]


def test_saving_the_height_style() -> None:
    text = "terrain:\n  height:\n    amplitude: 1\n"
    new = replace_terrain_params(text, "height", {"style": "terraces", "amplitude": 2.0})
    assert yaml.safe_load(new)["terrain"]["height"] == {"style": "terraces", "amplitude": 2}
    with pytest.raises(ValueError):
        replace_terrain_params(text, "height", {"style": "cliffs"})
