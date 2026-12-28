"""Critter model — a single unit moving along a hex path.

Critters are spawned by CritterWaves, move along a predefined hex path,
and can be damaged/killed by Structures. If they reach the end of the path,
they capture resources from the defender.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from gameserver.models.hex import HexCoord


class DamageType:
    """Shot/damage type constants."""

    NORMAL = 0
    BURN = 1
    COLD = 2
    SPLASH = 3


@dataclass
class Critter:
    """A single critter on the battlefield.

    Attributes:
        cid: Unique critter instance ID.
        iid: Item type identifier (references ItemDetails).
        health: Current hit points.
        max_health: Maximum hit points (for display).
        speed: Base movement speed in hex fields per second.
        armour: Damage reduction for non-burn damage.
        path: Ordered list of hex coordinates to follow.
        path_progress: Fractional position along the path (0.0 = start).

        capture: Resources captured when reaching the end.
        bonus: Resources granted to defender on kill.
        spawn_on_death: Critters spawned when this critter dies.

        slow_remaining_ms: Remaining slow effect duration in ms.
        slow_speed: Movement speed while slowed (hex/s).
        burn_remaining_ms: Remaining burn effect duration in ms.
        burn_dps: Burn damage per second.
        burn_source_sid: sid of the tower whose shot applied the active burn.
        last_hit_sid: sid of the tower that most recently damaged this critter.

        level: Critter level (for bosses).
        xp: Experience points (for bosses).
        is_boss: Whether this is a persistent boss.
    """

    cid: int
    iid: str
    health: float = 1.0
    max_health: float = 1.0
    speed: float = 0.15
    armour: float = 0.0
    path: list[HexCoord] = field(default_factory=list)
    path_progress: float = 0.0

    capture: dict[str, float] = field(default_factory=dict)
    bonus: dict[str, float] = field(default_factory=dict)
    spawn_on_death: dict[str, int] = field(default_factory=dict)
    value: float = 0.0   # Gold awarded to defender on kill
    damage: float = 1.0  # Life damage dealt to defender on reaching castle
    slots: int = 1       # Wave slot cost (multi-slot critters count proportionally for XP)

    # Status effects
    slow_remaining_ms: float = 0.0
    slow_speed: float = 0.0
    burn_remaining_ms: float = 0.0
    burn_dps: float = 0.0
    burn_source_sid: int = 0
    last_hit_sid: int = 0

    # Set to True when path_progress >= 1.0 (critter "at the gate").
    # Stays in battle.critters for one more shot-phase so in-flight shots
    # can still intercept it before it deals castle damage.
    reached_goal: bool = False

    # Which attacker spawned this critter (for multi-attacker loot attribution)
    owner_uid: int = 0

    # Visual scale (from ItemDetails.scale_factor)
    scale: float = 1.0
    # Vertical sprite shift, fraction of rendered sprite height (+ = up)
    sprite_y_offset: float = 0.0
    # Sprite manifest name from the YAML animation folder (util.sprites.sprite_key);
    # "" → client falls back to the IID
    sprite_key: str = ""

    # Boss fields
    level: int = 1
    xp: float = 0.0
    is_boss: bool = False

    # Ruler aura fields
    is_ruler: bool = False
    relic_iid: str = ""  # artifact this critter carries
    aura_radius: float = 0.0
    aura_effects: dict[str, float] = field(default_factory=dict)
    # Transient — reset and recomputed each tick by _apply_ruler_auras
    in_aura: bool = False
    aura_speed_modifier: float = 0.0
    aura_armour_modifier: float = 0.0

    # -- Derived properties ----------------------------------------------

    @property
    def is_alive(self) -> bool:
        return self.health > 0

    @property
    def is_finished(self) -> bool:
        return self.path_progress >= len(self.path) - 1

    @property
    def current_hex(self) -> HexCoord:
        """The hex field the critter is currently on."""
        idx = min(int(self.path_progress), len(self.path) - 1)
        return self.path[idx]

    @property
    def remainder_path(self) -> float:
        """Remaining hex fields to the end of the path."""
        return max(0.0, len(self.path) - 1 - self.path_progress)

    @property
    def effective_speed(self) -> float:
        """Current speed (hex/s) accounting for slow effects and ruler auras."""
        speed = self.slow_speed if self.slow_remaining_ms > 0 else self.speed
        return speed * (1.0 + self.aura_speed_modifier)
