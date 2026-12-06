"""Named building footprints on the hex grid.

A footprint is a tuple of axial (q, r) offsets relative to the anchor tile,
which is always (0, 0). Buildings reference a shape by name in
``buildings.yaml`` (``footprint: 3-triangle``).

Axial neighbours of (q, r): (q+1, r), (q-1, r), (q, r+1), (q, r-1),
(q+1, r-1), (q-1, r+1).
"""

from __future__ import annotations

Footprint = tuple[tuple[int, int], ...]

FOOTPRINTS: dict[str, Footprint] = {
    # 1 tile: the anchor only.
    "single": ((0, 0),),
    # 2 tiles side by side along the q axis: anchor + east neighbour.
    "2-strip": ((0, 0), (1, 0)),
    # 3 tiles in a straight line along the q axis, anchor in the middle.
    "3-strip": ((-1, 0), (0, 0), (1, 0)),
    # 3 tiles mutually adjacent (triangle): anchor, east, south-east.
    "3-triangle": ((0, 0), (1, 0), (0, 1)),
    # 5 tiles: truncated triangle, a row of 3 (q=0..2) over a row of 2 below.
    "5-triangle": ((0, 0), (1, 0), (2, 0), (0, 1), (1, 1)),
    # 4 tiles: rhombus of two rows of two.
    "4-block": ((0, 0), (1, 0), (0, 1), (1, 1)),
}

DEFAULT_FOOTPRINT = "single"


def resolve_footprint(name: str) -> Footprint:
    """Return the axial offsets for a footprint name.

    Raises:
        ValueError: If the name is unknown.
    """
    try:
        return FOOTPRINTS[name]
    except KeyError:
        raise ValueError(f"Unknown footprint {name!r}; known: {sorted(FOOTPRINTS)}") from None
