#!/usr/bin/env python3
"""Draw docs/boost_tiles.png: the tile numbers of ``building_boost_neighbor`` per footprint.

The numbering comes from the game code, so the chart cannot drift from it.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python_server" / "src"))

from gameserver.engine.building_boost import RINGS, ring_tiles  # noqa: E402
from gameserver.models.footprints import FOOTPRINTS  # noqa: E402

SIZE = 46  # hex center to corner, pixels
COLUMNS = 2
PANEL_W, PANEL_H = 800, 760
HEADER = 90
BACKGROUND = (20, 24, 32)
TEXT = (235, 238, 245)
BUILDING = (88, 166, 255)
RING_FILL = {"a": (255, 215, 0), "b": (126, 96, 190)}
RING_TEXT = {"a": (30, 24, 0), "b": (255, 255, 255)}


def _center(q: float, r: float) -> tuple[float, float]:
    return SIZE * 1.5 * q, SIZE * math.sqrt(3) * (q / 2 + r)


def _hexagon(x: float, y: float) -> list[tuple[float, float]]:
    return [
        (x + SIZE * 0.95 * math.cos(math.radians(60 * i)), y + SIZE * 0.95 * math.sin(math.radians(60 * i)))
        for i in range(6)
    ]


def _draw_footprint(draw: ImageDraw.ImageDraw, name: str, left: int, top: int) -> None:
    own = FOOTPRINTS[name]
    tiles = [(cell, BUILDING, "", TEXT) for cell in own]
    for ring, distance in RINGS.items():
        tiles += [
            (cell, RING_FILL[ring], f"{ring}{number}", RING_TEXT[ring])
            for number, cell in enumerate(ring_tiles(own, distance), start=1)
        ]
    centers = [_center(*cell) for cell, *_ in tiles]
    xs, ys = [x for x, _ in centers], [y for _, y in centers]
    dx = left + PANEL_W / 2 - (min(xs) + max(xs)) / 2
    dy = top + PANEL_H / 2 + 20 - (min(ys) + max(ys)) / 2
    for (x, y), (_cell, fill, label, color) in zip(centers, tiles):
        draw.polygon(_hexagon(x + dx, y + dy), fill=fill)
        if label:
            draw.text((x + dx, y + dy), label, fill=color, anchor="mm", font=ImageFont.load_default(28))
    draw.text((left + PANEL_W / 2, top + 30), name, fill=TEXT, anchor="mm", font=ImageFont.load_default(38))


def main() -> None:
    rows = math.ceil(len(FOOTPRINTS) / COLUMNS)
    image = Image.new("RGB", (COLUMNS * PANEL_W, HEADER + rows * PANEL_H), BACKGROUND)
    draw = ImageDraw.Draw(image)
    draw.text(
        (image.width / 2, HEADER / 2),
        "building_boost_neighbor: blue = building, a = first ring, b = second ring, north is up",
        fill=TEXT, anchor="mm", font=ImageFont.load_default(34),
    )
    for index, name in enumerate(FOOTPRINTS):
        _draw_footprint(draw, name, (index % COLUMNS) * PANEL_W, HEADER + (index // COLUMNS) * PANEL_H)
    image.save(ROOT / "docs" / "boost_tiles.png", optimize=True)


if __name__ == "__main__":
    main()
