"""Empire model — a player's complete game state.

An Empire holds all resources, buildings, research, armies, structures,
citizens, effects, artifacts, and the player's hex map.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from gameserver.models.army import Army, SpyArmy
from gameserver.models.critter import Critter
from gameserver.models.structure import Structure


@dataclass
class Ruler:
    """The named ruler of an empire."""

    name: str = ""
    type: str = ""
    xp: float = 0.0
    level: int = 1
    q: int = 0
    w: int = 0
    e: int = 0
    r: int = 0
    aura_choice: str = ""


@dataclass
class Empire:
    """Complete state of a player's empire.

    Attributes:
        uid: Player user ID.
        name: Empire display name.
        resources: Current resource amounts {key: amount}.
        buildings: Building IIDs → remaining effort (0 = complete).
        build_queue: IID of the building currently under construction.
            Only this item is progressed each tick.
        knowledge: Knowledge IIDs → remaining effort (0 = complete).
        research_queue: IID of the knowledge currently being researched.
            Only this item is progressed each tick.
        structures: Structure instances by SID.
        armies: Player's attack armies.
        spies: Player's spy armies.
        citizens: Citizen distribution {type: count}.
        effects: Accumulated passive effects {key: value}.
        artifacts: Collected artifact IIDs.
        bosses: Boss critters {iid: Critter}.
        max_life: Maximum life points.
        allied_uids: Mutually-allied partner uids (DB-derived, not persisted).
        rewarded_eras: Era keys whose one-time entry reward was already handled.
        ai_heat: AI difficulty level; raised by clean defenses, lowered by losses.
        ai_heat_era: Era in which ai_heat was last synced.
    """

    uid: int
    name: str = ""

    resources: dict[str, float] = field(default_factory=lambda: {
        "gold": 0.0,
        "culture": 0.0,
        "life": 10.0,
    })
    buildings: dict[str, float] = field(default_factory=dict)
    build_queue: Optional[str] = None
    knowledge: dict[str, float] = field(default_factory=dict)
    research_queue: Optional[str] = None
    structures: dict[int, Structure] = field(default_factory=dict)
    armies: list[Army] = field(default_factory=list)
    spies: list[SpyArmy] = field(default_factory=list)
    citizens: dict[str, int] = field(default_factory=lambda: {
        "merchant": 0,
        "scientist": 0,
        "artist": 0,
    })
    effects: dict[str, float] = field(default_factory=dict)
    # Derived by recalculate_effects: building boost per tile (q, r), for towers.
    boost_cells: dict[tuple[int, int], float] = field(default_factory=dict)
    item_upgrades: dict[str, dict[str, int]] = field(default_factory=dict)
    artifacts: list[str] = field(default_factory=list)
    artifact_acquired_at: dict[str, str] = field(default_factory=dict)  # iid → UTC ISO string
    # {iid: {"earned_at": unix_ts, "season": int}}
    trophies: dict[str, dict[str, Any]] = field(default_factory=dict)
    bosses: dict[str, Critter] = field(default_factory=dict)
    hex_map: dict[str, Any] = field(default_factory=dict)  # Composer hex tiles
    max_life: float = 10.0
    rewarded_eras: list[str] = field(default_factory=list)
    ai_heat: int = 0  # adapts the strength of AI armies to this player
    ai_heat_era: str = ""  # era the heat value was earned in
    ruler: Ruler = field(default_factory=Ruler)
    is_bot: bool = False
    # Mutually-allied partner uids — cached from alliance_declarations (DB is
    # the source of truth; this is repopulated at startup and kept in sync by
    # the diplomacy router). Not persisted to state.yaml.
    allied_uids: set[int] = field(default_factory=set)
    # -- Helpers ---------------------------------------------------------

    def get_effect(self, key: str, default: float = 0.0) -> float:
        """Look up an effect value with a default."""
        return self.effects.get(key, default)
