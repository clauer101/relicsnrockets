"""Pydantic request/response models for the REST API.

These models define the HTTP request bodies and response shapes.
They are intentionally separate from the WebSocket GameMessage models
to keep the REST API clean and self-documenting.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from pydantic import BaseModel, Field


# ===================================================================
# Auth
# ===================================================================


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    success: bool
    uid: int = 0
    token: str = ""
    reason: str = ""
    session_state: Optional[Dict[str, Any]] = None
    summary: Optional[Dict[str, Any]] = None


class SignupRequest(BaseModel):
    username: str
    password: str
    email: str = ""
    empire_name: str = ""
    is_bot: bool = False


class SignupResponse(BaseModel):
    success: bool
    uid: int = 0
    reason: str = ""


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class ChangeEmailRequest(BaseModel):
    current_password: str
    new_email: str


class ForgotPasswordRequest(BaseModel):
    identifier: str  # email or username


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


# ===================================================================
# Empire queries
# ===================================================================


class BuildRequest(BaseModel):
    iid: str
    # Anchor tile; required when a building is built for the first time.
    q: int | None = None
    r: int | None = None
    # Also buy the footprint tiles that are not owned yet (all or nothing).
    buy_tiles: bool = False


class MoveBuildingRequest(BaseModel):
    iid: str
    q: int
    r: int


class MoveTowerRequest(BaseModel):
    from_q: int
    from_r: int
    q: int
    r: int


class BuildResponse(BaseModel):
    success: bool
    iid: str = ""
    error: str = ""
    build_queue: str = ""
    research_queue: str = ""


class CitizenDistribution(BaseModel):
    merchant: int = 0
    scientist: int = 0
    artist: int = 0


class CitizenResponse(BaseModel):
    success: bool
    error: str = ""
    citizens: Optional[Dict[str, int]] = None


class MapSaveBody(BaseModel):
    tiles: Dict[str, Any]


class SavedMapRenameBody(BaseModel):
    name: str
    life: float | None = None


class GoldAdjustBody(BaseModel):
    amount: float
    reason: str = ""


class CultureAdjustBody(BaseModel):
    amount: float
    reason: str = ""


class MapSaveResponse(BaseModel):
    success: bool
    error: str = ""


class BuyTileRequest(BaseModel):
    q: int
    r: int


class BuyWaveRequest(BaseModel):
    aid: int


class BuyCritterSlotRequest(BaseModel):
    aid: int
    wave_number: int


class BuyWaveEraRequest(BaseModel):
    aid: int
    wave_number: int


class ArmyCreateRequest(BaseModel):
    name: str


class ArmyRenameRequest(BaseModel):
    name: str


class SiegeCorruptionRequest(BaseModel):
    enabled: bool


class WaveCreateRequest(BaseModel):
    pass  # Server decides critter type (SLAVE) and slots (5)


class WaveChangeRequest(BaseModel):
    critter_iid: str = ""
    slots: Optional[int] = None


class WaveReorderRequest(BaseModel):
    wave_ids: list[int]


class AttackRequest(BaseModel):
    target_uid: int = 0
    opponent_name: str = ""
    army_aid: int = 0


class SpyAttackRequest(BaseModel):
    target_uid: int = 0
    opponent_name: str = ""


class AllianceRequest(BaseModel):
    target_uid: int = 0


class SendMessageRequest(BaseModel):
    to_uid: Optional[int] = None  # None or 0 = global chat
    body: str = Field(min_length=1, max_length=1000)


class BattleFeedbackRequest(BaseModel):
    army_name: str
    rating: str  # "too_easy" or "too_hard"


class PushSubscribeRequest(BaseModel):
    subscription: dict[str, Any]  # Web Push subscription object from browser


class RulerSkillUpRequest(BaseModel):
    skill: str  # "q", "w", "e", or "r"


class ChooseRulerRequest(BaseModel):
    ruler_iid: str  # e.g. "MAJA", "NANDA", "LUCIEN"


class RulerAuraChoiceRequest(BaseModel):
    aura_effect: str  # one of the ruler's available aura_effect keys, or "" to clear


class BuyItemUpgradeRequest(BaseModel):
    iid: str   # e.g. "ARROW_TOWER" or "SOLDIER"
    stat: str  # e.g. "damage", "range", "health", "speed"


class SetRulerWaveRequest(BaseModel):
    aid: int
    wave_number: int
    ruler_iid: str  # ruler type e.g. "SCIENCE", or "" to remove


class RenameEmpireRequest(BaseModel):
    name: str
