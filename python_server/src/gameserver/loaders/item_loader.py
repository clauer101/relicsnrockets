"""Item loader — parses item YAML files into ItemDetails models.

Replaces the Java ItemInterpreter SAX parser.

Supports two modes:
  1. Single file with all sections (legacy items.yaml)
  2. Directory with per-category files: buildings.yaml, knowledge.yaml,
     structures.yaml, critters.yaml, artifacts.yaml
"""

from __future__ import annotations

from typing import Any

from pathlib import Path

import yaml

from gameserver.engine.building_boost import RINGS, parse_tile_name, ring_tiles
from gameserver.models.footprints import DEFAULT_FOOTPRINT, resolve_footprint
from gameserver.models.items import ItemDetails, ItemType

# Category keys and the file stems they map to.
_CATEGORIES = ("buildings", "knowledge", "structures", "critters", "artifacts", "wonders", "trophies")


_CATEGORY_TO_TYPE: dict[str, str] = {
    "trophies": "trophy",
}


def _type_for_category(cat: str) -> ItemType:
    """Map a plural category key to its ItemType enum value."""
    singular = _CATEGORY_TO_TYPE.get(cat, cat.rstrip("s"))  # buildings → building
    return ItemType(singular)


def _boost_neighbors(iid: str, attrs: dict[str, Any]) -> list[str]:
    """Return the validated ``building_boost_neighbor`` tile names of an item."""
    names = [str(n) for n in _as_list(attrs.get("building_boost_neighbor"))]
    if not names:
        return names
    footprint = resolve_footprint(_footprint_name(iid, attrs))
    sizes = {distance: len(ring_tiles(footprint, distance)) for distance in RINGS.values()}
    unknown = [n for n in names if (p := parse_tile_name(n)) is None or p[1] > sizes[p[0]]]
    if unknown:
        valid = ", ".join(f"{ring}1-{ring}{sizes[d]}" for ring, d in RINGS.items())
        raise ValueError(f"{iid}: unknown building_boost_neighbor {unknown}; this footprint has {valid}")
    return names


def _footprint_name(iid: str, attrs: dict[str, Any]) -> str:
    """Return the validated footprint name of an item (default: single)."""
    name = str(attrs.get("footprint", DEFAULT_FOOTPRINT))
    try:
        resolve_footprint(name)
    except ValueError as exc:
        raise ValueError(f"{iid}: {exc}") from exc
    return name


PLACEMENTS = ("tile", "border")


def _placement(iid: str, attrs: dict[str, Any]) -> str:
    """Return the validated placement mode of an item (default: tile)."""
    mode = str(attrs.get("placement", "tile"))
    if mode not in PLACEMENTS:
        raise ValueError(f"{iid}: unknown placement {mode!r} (expected one of {PLACEMENTS})")
    return mode


def _requirements(attrs: dict[str, Any]) -> list[str]:
    """Explicit requirements plus the predecessors of the chain (``builds_on`` is a requirement too)."""
    requirements = list(attrs.get("requirements", []))
    return requirements + [iid for iid in _as_list(attrs.get("builds_on")) if iid not in requirements]


def _as_list(value: str | list[str] | None) -> list[str]:
    """Normalize an optional scalar-or-list YAML field to a list."""
    if value is None:
        return []
    return [value] if isinstance(value, str) else list(value)


def _parse_section(type_key: str, section: dict[str, Any]) -> list[ItemDetails]:
    """Parse a single category section dict into ItemDetails."""
    item_type = _type_for_category(type_key)
    items: list[ItemDetails] = []
    for iid, attrs in (section or {}).items():
        if not isinstance(attrs, dict):
            continue
        items.append(ItemDetails(
            iid=iid,
            name=attrs.get("name", iid),
            description=attrs.get("description", ""),
            item_type=item_type,
            effort=float(attrs.get("effort", 0)),
            costs=attrs.get("costs", {}),
            requirements=_requirements(attrs),
            excludes=attrs.get("excludes", []),
            builds_on=_as_list(attrs.get("builds_on")),
            effects=attrs.get("effects") or {},
            damage=float(attrs.get("damage", 0)),
            range=float(attrs.get("range", 0)),
            reload_time_ms=float(attrs.get("reload_time", 0)),
            shot_speed=float(attrs.get("shot_speed", 0)),
            shot_type=attrs.get("shot_type", "normal"),
            shot_sprite=attrs.get("shot_sprite", ""),
            shot_sprite_scale=float(attrs.get("shot_sprite_scale", 1.0)),
            projectile_y_offset=float(attrs.get("projectile_y_offset", 0.0)),
            shot=attrs.get("shot", ""),
            shot_scale=float(attrs.get("shot_scale", 1.0)),
            shot_arc=float(attrs["shot_arc"]) if "shot_arc" in attrs else None,
            select=attrs.get("select", "first"),
            sprite=attrs.get("sprite", None),
            model=attrs.get("model", None),
            speed=float(attrs.get("speed", 0)),
            health=float(attrs.get("health", 0)),
            armour=float(attrs.get("armour", 0)),
            value=float(attrs.get("value", attrs.get("health", 0)) or 0),
            critter_damage=float(attrs.get("damage", 1.0)),
            slots=float(attrs.get("slots", 1)),
            time_between_ms=float(attrs.get("time_between", 500)),
            is_boss=bool(attrs.get("is_boss", False)),
            capture=attrs.get("capture", {}),
            bonus=attrs.get("bonus", {}),
            spawn_on_death=attrs.get("spawn_on_death", {}),
            scale_factor=float(attrs.get("scale_factor", 1.0)),
            sprite_y_offset=float(attrs.get("sprite_y_offset", 0.0)),
            animation=attrs.get("animation", ""),
            image=attrs.get("image", ""),
            footprint=_footprint_name(iid, attrs),
            placement=_placement(iid, attrs),
            waterside=bool(attrs.get("waterside", False)),
            building_boost_neighbor=_boost_neighbors(iid, attrs),
            era=attrs.get("era", ""),
            branch=attrs.get("branch", "main"),
            branch_label=attrs.get("branch_label", ""),
            subtype=attrs.get("type", ""),
            condition=attrs.get("condition") or {},
            critter_type=attrs.get("critter_type", ""),
            tower_type=attrs.get("tower_type", ""),
        ))
    return items


def load_items(path: str | Path = "config") -> list[ItemDetails]:
    """Load all item definitions from YAML file(s).

    Args:
        path: Either a directory containing per-category YAML files
              (buildings.yaml, knowledge.yaml, …) or a single YAML file
              with all sections (legacy mode).

    Returns:
        List of ItemDetails objects.
    """
    path = Path(path)
    items: list[ItemDetails] = []

    if path.is_dir():
        # ── Per-category files mode ────────────────────────
        for cat in _CATEGORIES:
            cat_file = path / f"{cat}.yaml"
            if not cat_file.exists():
                continue
            with cat_file.open() as f:
                data = yaml.safe_load(f) or {}
            items.extend(_parse_section(cat, data))
    else:
        # ── Single-file legacy mode ────────────────────────
        with path.open() as f:
            data = yaml.safe_load(f) or {}
        for cat in _CATEGORIES:
            section = data.get(cat, {}) or {}
            items.extend(_parse_section(cat, section))

    return items
