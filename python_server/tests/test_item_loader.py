"""Tests for item_loader — ensures config files load correctly."""

from pathlib import Path

import pytest

from gameserver.loaders.item_loader import load_items
from gameserver.models.items import ItemDetails, ItemType

# Path to the real config directory
CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"


class TestLoadItemsFromConfigDir:
    """Verify that load_items() works with the split per-category YAML files."""

    def test_config_directory_exists(self):
        assert CONFIG_DIR.is_dir(), f"Config directory not found: {CONFIG_DIR}"

    @pytest.mark.parametrize("category", ["buildings", "knowledge", "structures", "critters", "artifacts"])
    def test_category_file_exists(self, category):
        f = CONFIG_DIR / f"{category}.yaml"
        assert f.exists(), f"Missing config file: {f}"

    def test_load_returns_items(self):
        items = load_items(CONFIG_DIR)
        assert len(items) > 0, "No items loaded from config directory"

    def test_all_items_are_item_details(self):
        items = load_items(CONFIG_DIR)
        for item in items:
            assert isinstance(item, ItemDetails)

    def test_expected_categories_present(self):
        items = load_items(CONFIG_DIR)
        types_found = {item.item_type for item in items}
        for expected in (ItemType.BUILDING, ItemType.KNOWLEDGE, ItemType.STRUCTURE, ItemType.CRITTER, ItemType.ARTIFACT):
            assert expected in types_found, f"No items of type {expected} loaded"

    def test_expected_item_counts(self):
        """Smoke test: each category should have a plausible number of items."""
        items = load_items(CONFIG_DIR)
        by_type = {}
        for item in items:
            by_type.setdefault(item.item_type, []).append(item)

        assert len(by_type[ItemType.BUILDING]) >= 80
        assert len(by_type[ItemType.KNOWLEDGE]) >= 50
        assert len(by_type[ItemType.STRUCTURE]) >= 15
        assert len(by_type[ItemType.CRITTER]) >= 20
        assert len(by_type[ItemType.ARTIFACT]) >= 10

    def test_items_have_iid_and_name(self):
        items = load_items(CONFIG_DIR)
        for item in items:
            assert item.iid, f"Item missing iid: {item}"
            assert item.name, f"Item missing name: {item}"

    def test_buildings_have_effort(self):
        items = load_items(CONFIG_DIR)
        buildings = [i for i in items if i.item_type == ItemType.BUILDING]
        # INIT and BASE_CAMP are special start markers with no effort
        for b in buildings:
            if b.iid in ("INIT", "BASE_CAMP"):
                continue
            assert b.effort > 0, f"Building {b.iid} has no effort value"

    def test_knowledge_have_effort(self):
        items = load_items(CONFIG_DIR)
        knowledge = [i for i in items if i.item_type == ItemType.KNOWLEDGE]
        for k in knowledge:
            assert k.effort > 0, f"Knowledge {k.iid} has no effort value"


class TestStructureSelectAttribute:
    """Verify the 'select' targeting strategy field on structure items."""

    def test_all_structures_have_select(self):
        items = load_items(CONFIG_DIR)
        structures = [i for i in items if i.item_type == ItemType.STRUCTURE]
        for s in structures:
            assert hasattr(s, "select"), f"Structure {s.iid} is missing 'select'"

    def test_all_structures_select_is_first(self):
        items = load_items(CONFIG_DIR)
        structures = [i for i in items if i.item_type == ItemType.STRUCTURE]
        for s in structures:
            assert s.select == "first", f"Structure {s.iid} has select={s.select!r}, expected 'first'"

    def test_select_default_is_first(self, tmp_path):
        (tmp_path / "structures.yaml").write_text(
            "MY_TOWER:\n  name: Test Tower\n  damage: 5\n  range: 2\n"
        )
        items = load_items(tmp_path)
        assert len(items) == 1
        assert items[0].select == "first"

    def test_select_last_parsed(self, tmp_path):
        (tmp_path / "structures.yaml").write_text(
            "SNIPER:\n  name: Sniper\n  damage: 10\n  range: 5\n  select: last\n"
        )
        items = load_items(tmp_path)
        assert items[0].select == "last"

    def test_select_random_parsed(self, tmp_path):
        (tmp_path / "structures.yaml").write_text(
            "SPLASH:\n  name: Splash\n  damage: 3\n  range: 2\n  select: random\n"
        )
        items = load_items(tmp_path)
        assert items[0].select == "random"


class TestLoadItemsFromSingleFile:
    """Verify legacy single-file mode still works."""

    def test_load_from_single_file(self, tmp_path):
        f = tmp_path / "items.yaml"
        f.write_text(
            "buildings:\n"
            "  hut:\n"
            "    name: Hut\n"
            "    effort: 100\n"
            "knowledge:\n"
            "  fire:\n"
            "    name: Fire\n"
            "    effort: 50\n"
        )
        items = load_items(f)
        assert len(items) == 2
        types = {i.item_type for i in items}
        assert ItemType.BUILDING in types
        assert ItemType.KNOWLEDGE in types

    def test_missing_file_raises(self, tmp_path):
        with pytest.raises(FileNotFoundError):
            load_items(tmp_path / "nonexistent.yaml")

    def test_empty_file(self, tmp_path):
        f = tmp_path / "items.yaml"
        f.write_text("")
        items = load_items(f)
        assert items == []


class TestLoadItemsFromDirectory:
    """Verify directory mode with synthetic files."""

    def test_load_from_directory(self, tmp_path):
        (tmp_path / "buildings.yaml").write_text(
            "hut:\n  name: Hut\n  effort: 100\n"
            "farm:\n  name: Farm\n  effort: 200\n"
        )
        (tmp_path / "critters.yaml").write_text(
            "wolf:\n  name: Wolf\n  health: 50\n  speed: 1.5\n"
        )
        items = load_items(tmp_path)
        assert len(items) == 3
        types = {i.item_type for i in items}
        assert types == {ItemType.BUILDING, ItemType.CRITTER}

    def test_empty_directory(self, tmp_path):
        items = load_items(tmp_path)
        assert items == []

    def test_partial_categories(self, tmp_path):
        """Only some category files present — should not error."""
        (tmp_path / "artifacts.yaml").write_text(
            "ring:\n  name: Ring of Power\n"
        )
        items = load_items(tmp_path)
        assert len(items) == 1
        assert items[0].item_type == ItemType.ARTIFACT


class TestScaleFactor:
    """`scale_factor` is the one visual size field of critters and towers (YAML key = ItemDetails field)."""

    def test_critter_scale_factor_loaded_from_yaml(self, tmp_path):
        (tmp_path / "critters.yaml").write_text(
            "BIG:\n  critter_type: tank\n  era: stone\n  name: Big\n  scale_factor: 2.5\n"
            "SMALL:\n  critter_type: tank\n  era: stone\n  name: Small\n"
        )
        items = {i.iid: i for i in load_items(tmp_path)}
        assert items["BIG"].scale_factor == 2.5
        assert items["SMALL"].scale_factor == 1.0

    def test_tower_scale_factor_loaded_from_yaml(self, tmp_path):
        (tmp_path / "structures.yaml").write_text(
            "TOWER:\n  tower_type: strong\n  era: stone\n  name: T\n  scale_factor: 0.5\n"
        )
        assert load_items(tmp_path)[0].scale_factor == 0.5

    def test_old_scale_key_is_gone_from_config(self):
        for name in ("critters.yaml", "structures.yaml"):
            text = (CONFIG_DIR / name).read_text()
            assert "\n  scale:" not in text and "scaling_factor" not in text, name

    def test_every_critter_and_tower_config_has_scale_factor(self):
        for name in ("critters.yaml", "structures.yaml"):
            text = (CONFIG_DIR / name).read_text()
            assert text.count("\n  scale_factor:") == text.count("\n  era:"), name

    def test_sprite_manifest_fields_use_scale_factor(self, tmp_path):
        from gameserver.network.web_server import sprite_display_fields

        critters = tmp_path / "critters.yaml"
        critters.write_text("BIG:\n  animation: assets/sprites/critters/big\n  scale_factor: 1.8\n")
        rulers = tmp_path / "rulers.yaml"
        rulers.write_text("")
        assert sprite_display_fields(critters, rulers)["big"]["scale"] == 1.8

    def test_parse_critters_reads_scale_factor(self, tmp_path):
        from gameserver.network.web_server import _parse_critters

        path = tmp_path / "critters.yaml"
        path.write_text("BIG:\n  animation: assets/sprites/critters/big\n  scale_factor: 1.8\n")
        assert _parse_critters(tmp_path, path)[0]["scale"] == 1.8


def test_walls_are_placed_on_the_border():
    items = {i.iid: i for i in load_items(CONFIG_DIR)}
    walls = {"EARTH_WALL", "PALISADE", "CITY_WALLS", "ELECTRIC_FENCE"}
    assert {iid for iid, i in items.items() if i.placement == "border"} == walls


def test_builds_on_is_also_a_requirement():
    items = {i.iid: i for i in load_items(CONFIG_DIR)}
    for item in items.values():
        for pred in item.builds_on:
            assert pred in item.requirements, f"{item.iid} builds on {pred} without requiring it"
    assert items["PALISADE"].requirements.count("EARTH_WALL") == 1
