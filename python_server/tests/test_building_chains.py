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
