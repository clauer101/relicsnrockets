"""Tests for named building footprints."""

import pytest

from gameserver.loaders.item_loader import load_items
from gameserver.models.footprints import FOOTPRINTS, resolve_footprint
from gameserver.models.items import ItemType

_DIRS = ((1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1))


@pytest.mark.parametrize("name", sorted(FOOTPRINTS))
def test_shape_is_contiguous_and_contains_anchor(name):
    tiles = set(resolve_footprint(name))
    assert (0, 0) in tiles
    seen, todo = set(), [(0, 0)]
    while todo:
        q, r = todo.pop()
        if (q, r) in seen:
            continue
        seen.add((q, r))
        todo += [(q + dq, r + dr) for dq, dr in _DIRS if (q + dq, r + dr) in tiles]
    assert seen == tiles


def test_unknown_footprint_raises():
    with pytest.raises(ValueError):
        resolve_footprint("nope")


def test_all_buildings_have_valid_footprint():
    for item in load_items("config"):
        if item.item_type == ItemType.BUILDING:
            resolve_footprint(item.footprint)
