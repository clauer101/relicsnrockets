"""Relic (artifact) state that persists across ticks and restarts."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class FreeRelic:
    """An artifact that is in play but held by no empire.

    Attributes:
        next_spawn_at: Unix time from which a new carrier may be sent.
        blocked_uid: Empire that last lost it and is not targeted again yet.
        blocked_until: Unix time at which that block ends.
    """

    next_spawn_at: float = 0.0
    blocked_uid: int = 0
    blocked_until: float = 0.0


@dataclass
class RelicState:
    """Season-wide relic state.

    Attributes:
        active: True once any empire has reached Era III.
        free: Relics in play without a holder, keyed by artifact iid.
    """

    active: bool = False
    free: dict[str, FreeRelic] = field(default_factory=dict)
