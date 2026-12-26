"""Item definition models.

Defines all game items: buildings, knowledge, structures, critters, artifacts, wonders.
Loaded from config/items.yaml via the item_loader.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class ItemType(Enum):
    """The category of a game item."""

    BUILDING = "building"
    KNOWLEDGE = "knowledge"
    STRUCTURE = "structure"
    CRITTER = "critter"
    ARTIFACT = "artifact"
    WONDER = "wonder"
    TROPHY = "trophy"


@dataclass(frozen=True)
class ItemDetails:
    """Complete definition of a game item.

    Not all fields apply to all item types. Type-irrelevant fields keep their
    defaults and are ignored by the consuming code.

    Attributes:
        iid: Unique item identifier string.
        name: Human-readable display name.
        description: Extended description of the item.
        item_type: Category of the item.
        effort: Build / research effort (buildings, knowledge, wonders).
        costs: Resource costs to build / research. {resource_key: amount}
        requirements: List of IIDs that must be completed first.
        builds_on: IIDs of the previous building(s) in this building's chain
            (empty = chain head; several = chains merge here).
        effects: Passive effects granted. {effect_key: value}

        # Structure-specific
        damage: Damage per shot.
        range: Targeting range in hex fields.
        reload_time_ms: Milliseconds between shots.
        shot_speed: Projectile speed in hex fields per second.
        shot_type: Visual shot type identifier.

        # Critter-specific
        speed: Movement speed in hex fields per second.
        health: Hit points.
        armour: Damage reduction.
        slots: Slot cost per critter in a wave.
        time_between_ms: Milliseconds between critter spawns in a wave.
        is_boss: Whether this is a persistent boss critter.
        capture: Resources captured when critter reaches the end. {key: amount}
        bonus: Resources granted to defender on kill. {key: amount}
        spawn_on_death: Critters spawned when this critter dies. {iid: count}
    """

    iid: str = ""
    name: str = ""
    item_type: ItemType = ItemType.BUILDING

    # Common
    effort: float = 0.0
    costs: dict[str, float] = field(default_factory=dict)
    requirements: list[str] = field(default_factory=list)
    excludes: list[str] = field(default_factory=list)
    builds_on: list[str] = field(default_factory=list)
    effects: dict[str, float] = field(default_factory=dict)
    description: str = ""

    # Structure
    damage: float = 0.0
    range: float = 0.0
    reload_time_ms: float = 0.0
    shot_speed: float = 0.0
    shot_type: str = "normal"
    shot_sprite: str = ""  # Sprite URL for the projectile visual
    shot_sprite_scale: float = 1.0  # Size multiplier for the projectile sprite (2.0 = double size)
    projectile_y_offset: float = 0.0  # Vertical origin offset as fraction of tower sprite height
    shot: str = ""  # Key of the projectile in config/shots.yaml (3D world)
    shot_scale: float = 1.0  # 3D projectile size on top of shot_sprite_scale
    shot_arc: float | None = None  # 3D arc height override (None = the shot's own)
    select: str = "first"  # Targeting strategy: first | last | random
    sprite: str | None = None
    model: str | None = None  # 3D model path (GLB) relative to the web root

    # Critter
    speed: float = 0.0
    health: float = 0.0
    armour: float = 0.0
    value: float = 0.0  # Gold awarded to defender on kill
    critter_damage: float = 1.0  # Life damage dealt to defender on reaching castle
    slots: float = 1.0
    time_between_ms: float = 500.0
    is_boss: bool = False
    capture: dict[str, float] = field(default_factory=dict)
    bonus: dict[str, float] = field(default_factory=dict)
    spawn_on_death: dict[str, int] = field(default_factory=dict)
    scale_factor: float = 1.0  # Size multiplier of the visual (critter: 2D sprite and 3D model; tower: 3D model, era-based)
    sprite_y_offset: float = 0.0  # Vertical sprite shift, fraction of rendered sprite height (+ = up)
    animation: str = ""  # Sprite path without .webp, e.g. assets/sprites/critters/slave
    image: str = ""  # Image path without .webp, e.g. assets/sprites/buildings/hangar
    footprint: str = "single"  # Building footprint name, see models/footprints.py (buildings only)
    # Buildings: tiles reached by building_boost_effect / tower_boost_effect, see engine/building_boost.py
    building_boost_neighbor: list[str] = field(default_factory=list)
    placement: str = "tile"  # Buildings: "tile" (footprint on the hex map) or "border" (walls on the empire's outline)
    waterside: bool = False  # Buildings: at least one tile must border a lake or river, none may be a slope (engine/terrain.py)
    era: str = ""    # Era key from YAML (e.g. "stone")
    branch: str = "main"  # Tech tree grid column: left | right | main (layout only)
    branch_label: str = ""  # Free-text label shown in the research queue (e.g. "Trade")
    subtype: str = ""  # Artifact rarity: "normal" | "legendary"
    condition: dict[str, object] = field(default_factory=dict)  # Trophy unlock condition
    # Critter classification: fast | tank | carrier | bulk | spread | boss
    critter_type: str = ""
    # Tower classification: splash | fast | strong | slow | burn
    tower_type: str = ""
