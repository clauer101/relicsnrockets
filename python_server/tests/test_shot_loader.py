"""shots.yaml catalog: format, and every tower that shoots names an existing entry."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from gameserver.loaders.item_loader import load_items
from gameserver.loaders.shot_loader import load_shots

CONFIG = Path(__file__).resolve().parent.parent / "config"


def test_catalog_loads_and_is_valid() -> None:
    shots = load_shots(CONFIG / "shots.yaml")
    assert {"stone", "arrow", "bolt", "cannonball", "bullet", "rocket", "tar",
            "fireball", "iceball", "steam", "lightning", "laser", "radiowave"} <= set(shots)


def test_every_shooting_tower_names_a_shot() -> None:
    shots = load_shots(CONFIG / "shots.yaml")
    raw = yaml.safe_load((CONFIG / "structures.yaml").read_text(encoding="utf-8"))
    shooting = {iid for iid, attrs in raw.items() if isinstance(attrs, dict) and "shot_sprite" in attrs}
    assert shooting
    for iid in sorted(shooting):
        key = raw[iid].get("shot")
        assert key, f"{iid} has no shot:"
        assert key in shots, f"{iid} refers to unknown shot '{key}'"


def test_tower_fields_reach_the_item() -> None:
    items = {i.iid: i for i in load_items(str(CONFIG))}
    catapult = items["CATAPULTS"]
    assert (catapult.shot, catapult.shot_scale, catapult.shot_arc) == ("stone", 1.7, 0.45)
    assert items["BASIC_TOWER"].shot_arc is None


@pytest.mark.parametrize("entry", [
    {"parts": ["x"], "motion": "spiral"},
    {"parts": [], "motion": "flight"},
    {"parts": ["x"], "motion": "flight", "explosion": {"duration_ms": 0, "color": "#ffffff"}},
    {"parts": ["x"], "motion": "flight", "explosion": {"duration_ms": 100, "color": "orange"}},
])
def test_invalid_entries_are_rejected(tmp_path: Path, entry: dict) -> None:
    path = tmp_path / "shots.yaml"
    path.write_text(yaml.safe_dump({"bad": entry}), encoding="utf-8")
    with pytest.raises(ValueError):
        load_shots(path)
