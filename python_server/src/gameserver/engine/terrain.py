"""World terrain of the running season (see docs/WORLD_TERRAIN.md).

The map is generated once, at the season wipe, from ``game.yaml`` → ``terrain``
by the JavaScript generator the designer tool uses (``web/tools/terrain``), and
written below the data directory. It is frozen afterwards: nothing but the next
wipe writes it, and a restart only loads it. Without a map file the world is grass.
"""

from __future__ import annotations

import json
import logging
import os
import random
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Optional

log = logging.getLogger(__name__)

# Terrain types that can never be bought or built on
IMPASSABLE = frozenset({"lake", "river", "rock"})
# Terrain types a waterside building (harbor) opens to; under a bridge there is no room for it
WATER = frozenset({"lake", "river"})
# Edge (index into HEX_DIRS) where the deck of a bridge model starts at rotation 0
_DECK_BASE = {"bridge_a": 1, "bridge_b": 2}
_GENERATE_ATTEMPTS = 5


def _cli_path() -> Path:
    web_dir = os.environ.get("WEB_DIR")
    base = Path(web_dir) if web_dir else Path(__file__).resolve().parents[4] / "web"
    return base / "tools" / "terrain" / "cli.mjs"


# Parameters of web/tools/terrain/generator.js that game.yaml stores
GENERATOR_PARAMS = (
    "radius", "spawnClear", "lakeDensity", "lakeMin", "lakeMax", "riverDensity", "meander", "tributaries",
    "bridgeSpacing", "forestDensity", "forestCluster", "fieldDensity", "fieldCluster", "rockDensity", "rockSize",
)


# Height profile, two styles: "hills" (web/tools/terrain/heightfield.js) and
# "terraces" (terraces.js, with unbuildable slope hexes)
HEIGHT_STYLES = ("hills", "terraces")
# Numeric parameter -> allowed range
HEIGHT_PARAMS = {
    "amplitude": (0.0, 2.5), "density": (0.0, 2.0), "wavelength": (4.0, 30.0), "spacing": (3.0, 8.0), "shore": (1.0, 8.0),
}


def replace_terrain_params(yaml_text: str, section: str, params: Mapping[str, float | str]) -> str:
    """``game.yaml`` text with a new ``terrain.<section>`` block; everything else stays.

    ``section`` is ``generator`` or ``height``.
    """
    names = GENERATOR_PARAMS if section == "generator" else ("style", *HEIGHT_PARAMS)
    unknown = sorted(set(params) - set(names))
    if unknown or not params:
        raise ValueError(f"unknown or missing {section} parameters: {', '.join(unknown)}")
    if section == "generator":
        if any(isinstance(value, str) for value in params.values()):
            raise ValueError("generator parameters are numbers")
        if not 20 <= float(params.get("radius", 60)) <= 150 or not 2 <= float(params.get("spawnClear", 3)) <= 5:
            raise ValueError("radius must be 20-150 and spawnClear 2-5")
    else:
        for name, value in params.items():
            if name == "style":
                if value not in HEIGHT_STYLES:
                    raise ValueError(f"style must be one of {', '.join(HEIGHT_STYLES)}")
                continue
            low, high = HEIGHT_PARAMS[name]
            if isinstance(value, str) or not low <= value <= high:
                raise ValueError(f"{name} must be {low:g}-{high:g}")
    block = "".join(f"    {key}: {value if isinstance(value, str) else format(value, 'g')}\n" for key, value in params.items())
    pattern = re.compile(
        rf"^(terrain:\n(?:(?:  .*)?\n)*?  {section}:(?:[ \t]+#.*)?\n)(?:    .*\n?)*", re.MULTILINE)
    text, count = pattern.subn(lambda m: m.group(1) + block, yaml_text, count=1)
    if not count:
        raise ValueError(f"game.yaml has no terrain.{section} block")
    return text


class TerrainService:
    """Loads, generates and answers questions about the season terrain."""

    def __init__(self, data_dir: Path, get_config: Callable[[], Any]) -> None:
        self._data_dir = data_dir
        self._get_config = get_config
        self._tiles: dict[tuple[int, int], dict[str, Any]] = {}
        self._params: dict[str, Any] = {}
        self._data: Optional[dict[str, Any]] = None
        self._slopes: set[tuple[int, int]] = set()
        self._all_slopes: set[tuple[int, int]] = set()

    # -- Configuration -----------------------------------------------

    def _config(self) -> dict[str, Any]:
        gc = self._get_config()
        return dict(getattr(gc, "terrain", None) or {})

    def _map_path(self) -> Optional[Path]:
        name = self._config().get("map_file")
        return self._data_dir / str(name) if name else None

    @property
    def spawn_spacing(self) -> int:
        """Spacing of the loaded map (frozen), else the configured one."""
        gc = self._get_config()
        spacing: Any = self._params.get("spawnSpacing") or getattr(gc, "empire_spawn_spacing", 11)
        return int(spacing)

    @property
    def spawn_clear(self) -> int:
        """Radius of the clearing around a spawn position."""
        generator: dict[str, Any] = self._config().get("generator") or {}
        clear: Any = self._params.get("spawnClear") or generator.get("spawnClear") or 3
        return int(clear)

    def price_factor(self, terrain_type: str) -> float:
        """Tile price multiplier for buying (and thereby clearing) this terrain."""
        if terrain_type not in ("forest", "field"):
            return 1.0
        return float(self._config().get(f"{terrain_type}_price_factor", 1.0))

    # -- Persistence -------------------------------------------------

    def _adopt(self, data: Optional[dict[str, Any]]) -> None:
        self._data = data
        self._params = dict(data["params"]) if data else {}
        self._tiles = {(t["q"], t["r"]): t for t in data["tiles"]} if data else {}
        terraces = (data or {}).get("terraces") or {}
        self._all_slopes = {(q, r) for q, r in terraces.get("slopes", [])}
        # Slopes that are closed to every building
        self._slopes = set() if (data or {}).get("slopes_buildable", True) else self._all_slopes

    def load(self) -> bool:
        """Load the season map from disk. Returns False if there is none."""
        path = self._map_path()
        if path is None or not path.exists():
            self._adopt(None)
            return False
        # A damaged map must stop the start: playing on grass would break the season
        data = json.loads(path.read_text(encoding="utf-8"))
        self._adopt(data)
        log.info("Terrain loaded: %s (%d tiles, seed %s)", path, len(self._tiles), self._params.get("seed"))
        return True

    def clear(self) -> None:
        """Drop the season map: the world is grass."""
        path = self._map_path()
        if path is not None:
            path.unlink(missing_ok=True)
        self._adopt(None)

    def new_season_map(self, season: int, seed: Optional[int] = None) -> bool:
        """Generate and store a random map. Only the season wipe may call this.

        On failure the old map is removed (the new season plays on grass) and
        False is returned; a wipe must never fail because of the terrain.
        """
        self.clear()
        path = self._map_path()
        generator = self._config().get("generator")
        if path is None or not generator:
            return False
        try:
            height = self._config().get("height")
            params = dict(generator)
            if height and height.get("style") == "terraces":
                params["height"] = dict(height)  # floors and slopes are part of the map
            data = self._generate(params, seed)
            if height:  # frozen with the map: the relief must not change during a season
                data["height"] = dict(height)
            if "terraces" in data:  # so is what may stand on a slope
                data["slopes_buildable"] = bool(self._config().get("slopes_buildable", True))
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
            tmp.replace(path)
            shutil.copy2(path, path.with_name(f"season_{season}_archive.json"))
            self._adopt(data)
        except Exception:
            log.exception("Terrain generation failed — season %d plays without terrain", season)
            return False
        log.info("Terrain generated for season %d: seed %s, %d tiles", season, data["params"]["seed"], len(self._tiles))
        return True

    def _generate(self, generator: dict[str, Any], seed: Optional[int]) -> dict[str, Any]:
        node = os.environ.get("NODE_BINARY") or shutil.which("node")
        if not node:
            raise RuntimeError("node not found (set NODE_BINARY)")
        generator["spawnSpacing"] = int(self._get_config().empire_spawn_spacing)
        for attempt in range(_GENERATE_ATTEMPTS):
            generator["seed"] = seed + attempt if seed is not None else random.randrange(1_000_000)
            result = subprocess.run(
                [node, str(_cli_path())], input=json.dumps(generator),
                capture_output=True, text=True, timeout=60, check=False,
            )
            if result.returncode != 0:
                raise RuntimeError(f"terrain generator failed: {result.stderr.strip()[-500:]}")
            data: dict[str, Any] = json.loads(result.stdout)
            if data.pop("unreachable", 0) == 0:
                return data
        raise RuntimeError("no map with all spawn positions reachable")

    # -- Queries -----------------------------------------------------

    def type_at(self, q: int, r: int) -> str:
        tile = self._tiles.get((q, r))
        return str(tile["type"]) if tile else "grass"

    def at_water(self, cells: Iterable[tuple[int, int]]) -> bool:
        """Whether one of the cells borders a lake or river. A world without terrain has no water to ask for: True."""
        if not self._tiles:
            return True
        return any(
            self.type_at(q + dq, r + dr) in WATER
            for q, r in cells for dq, dr in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1)))

    def is_slope(self, q: int, r: int) -> bool:
        """A slope nothing can be built on (``slopes_buildable: false``): path only."""
        return (q, r) in self._slopes

    def on_slope(self, cells: Iterable[tuple[int, int]]) -> bool:
        """Whether one of the cells is a slope of a terraced map, buildable for others or not."""
        return any(cell in self._all_slopes for cell in cells)

    def bridge_tile(self, q: int, r: int) -> Optional[str]:
        """Hex-map tile type of a bridge (``bridge_<axis>``), or None."""
        tile = self._tiles.get((q, r))
        if not tile or tile["type"] != "bridge":
            return None
        return f"bridge_{(_DECK_BASE[tile['variant']] + int(tile['rot'])) % 3}"

    def client_data(self) -> dict[str, Any]:
        """The whole map for clients (empty without terrain).

        With a height profile also ``height`` (its parameters) and ``seed``, and
        for the terraced style ``terraces`` (floor and slope hexes) and ``slopes_buildable``.
        """
        if not self._data:
            return {"tiles": []}
        data: dict[str, Any] = {"tiles": self._data["tiles"]}
        if "height" in self._data:
            data["height"] = self._data["height"]
            data["seed"] = self._data["params"]["seed"]
        if "terraces" in self._data:
            data["terraces"] = self._data["terraces"]
            data["slopes_buildable"] = self._data.get("slopes_buildable", True)
        return data
