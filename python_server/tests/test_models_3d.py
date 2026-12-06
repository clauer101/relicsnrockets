"""3D model mapping: every tower and critter names its GLB via the YAML `model` field."""

from pathlib import Path

import pytest

from gameserver.loaders.item_loader import load_items
from gameserver.models.items import ItemType

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"
WEB_DIR = Path(__file__).resolve().parents[2] / "web"
MODEL_ROOT = "3d_high"

# Critters that have no delivered model yet; the 3D client renders a placeholder.
CRITTERS_WITHOUT_MODEL: set[str] = set()


@pytest.fixture(scope="module")
def items():
    return load_items(CONFIG_DIR)


def _of_type(items, item_type):
    return [i for i in items if i.item_type == item_type]


def test_every_structure_has_model(items):
    missing = [i.iid for i in _of_type(items, ItemType.STRUCTURE) if not i.model]
    assert not missing, f"Structures without model: {missing}"


def test_every_critter_has_model_except_allowlist(items):
    missing = {i.iid for i in _of_type(items, ItemType.CRITTER) if not i.model}
    assert missing == CRITTERS_WITHOUT_MODEL


def test_model_paths_follow_convention(items):
    for item in _of_type(items, ItemType.STRUCTURE) + _of_type(items, ItemType.CRITTER):
        if not item.model:
            continue
        folder = "structures" if item.item_type == ItemType.STRUCTURE else "critters"
        assert item.model.startswith(f"assets/3d/{folder}/"), item.iid
        assert item.model.endswith(".glb"), item.iid


def _model_file(model: str) -> Path:
    """File of a model: the YAML path is a logical id, files live in 3d_high/."""
    rel = model.removeprefix("assets/3d/").replace("structures/", "towers/", 1)
    return WEB_DIR / "assets" / MODEL_ROOT / rel


@pytest.mark.skipif(not (WEB_DIR / "assets" / MODEL_ROOT / "towers").is_dir(),
                    reason="GLB files are not part of this checkout")
def test_model_files_exist(items):
    missing = [f"{i.iid}: {i.model}" for i in items if i.model and not _model_file(i.model).is_file()]
    assert not missing, f"model files not found: {missing}"


def test_tower_scale_factor_grows_with_era(items):
    """Towers grow from 0.5 (stone) to 1.0 (future)."""
    from gameserver.util.eras import ERA_ORDER

    towers = _of_type(items, ItemType.STRUCTURE)
    for item in towers:
        expected = 0.5 + 0.5 * ERA_ORDER.index(item.era) / (len(ERA_ORDER) - 1)
        assert item.scale_factor == pytest.approx(expected), item.iid
