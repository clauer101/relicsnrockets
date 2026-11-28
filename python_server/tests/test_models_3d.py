"""3D model mapping: every tower and critter names its GLB via the YAML `model` field."""

from pathlib import Path

import pytest

from gameserver.loaders.item_loader import load_items
from gameserver.models.items import ItemType

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"
WEB_DIR = Path(__file__).resolve().parents[2] / "web"
MODELS_DIR = WEB_DIR / "assets" / "3d"

# Critters that have no delivered model yet; the 3D client renders a placeholder.
CRITTERS_WITHOUT_MODEL = {"CARGO"}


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


def _variant(model: str, quality: str) -> Path:
    """File of a model variant: the YAML path is a logical id, files live in hi/ and lo/."""
    path = WEB_DIR / model
    return path.parent / quality / path.name


@pytest.mark.skipif(not (MODELS_DIR / "structures" / "hi").is_dir(),
                    reason="GLB files are not part of this checkout")
@pytest.mark.parametrize("quality", ["hi", "lo"])
def test_model_files_exist(items, quality):
    missing = [f"{i.iid}: {i.model}" for i in items if i.model and not _variant(i.model, quality).is_file()]
    assert not missing, f"{quality} model files not found: {missing}"
