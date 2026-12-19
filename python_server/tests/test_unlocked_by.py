from gameserver.engine.upgrade_provider import UpgradeProvider
from gameserver.models.items import ItemDetails, ItemType


def _provider(*items: ItemDetails) -> UpgradeProvider:
    up = UpgradeProvider()
    up.load(list(items))
    return up


def _item(iid: str, item_type: ItemType, *requirements: str) -> ItemDetails:
    return ItemDetails(iid=iid, name=iid, item_type=item_type, requirements=list(requirements))


def test_only_items_missing_nothing_else_are_unlocked():
    up = _provider(
        _item("A", ItemType.KNOWLEDGE),
        _item("B", ItemType.KNOWLEDGE),
        _item("HUT", ItemType.BUILDING, "A"),
        _item("TOWER", ItemType.STRUCTURE, "A", "B"),
    )

    assert [i.iid for i in up.unlocked_by("A", set())] == ["HUT"]
    assert [i.iid for i in up.unlocked_by("A", {"B"})] == ["HUT", "TOWER"]
