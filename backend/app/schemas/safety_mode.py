import uuid
from datetime import datetime
from typing import Optional, List, Any
from pydantic import BaseModel, Field, ConfigDict


class SafetyModeActivateRequest(BaseModel):
    check_in_interval_minutes: int = Field(default=15, ge=1, le=1440, description="Check-in interval in minutes")
    grace_period_minutes: int = Field(default=5, ge=1, le=120, description="Grace period before escalation in minutes")
    escalation_enabled: bool = Field(default=True, description="Whether escalation notifications should be triggered if check-in missed")
    escalation_contacts: Optional[List[str]] = Field(default=None, description="List of contact IDs or phone numbers for escalation")
    share_live_location: bool = Field(default=False, description="Automatically start live location sharing during safety mode")
    current_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    current_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(default=None, ge=0.0)
    trip_id: Optional[uuid.UUID] = Field(default=None, description="Optional active journey ID to associate with this safety session")


class SafetyCheckInConfirmRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=255, description="Optional note confirming safe condition")
    current_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    current_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(default=None, ge=0.0)


class SafetyLocationUpdateRequest(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(default=None, ge=0.0)
    speed_mps: Optional[float] = Field(default=None, ge=0.0)


class SafetyCheckInResponse(BaseModel):
    id: uuid.UUID
    session_id: uuid.UUID
    sequence: int
    interval_minutes: int
    grace_minutes: int
    deadline: datetime
    grace_deadline: datetime
    seconds_remaining: int
    is_overdue: bool
    is_in_grace_period: bool
    status: str
    confirmed_at: Optional[datetime] = None
    escalated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class SafetyModeEventResponse(BaseModel):
    id: uuid.UUID
    event_type: str
    details: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SafetyModeSessionResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    status: str
    check_in_interval_minutes: int
    grace_period_minutes: int
    escalation_enabled: bool
    escalation_contacts: List[str]
    share_live_location: bool
    live_share_id: Optional[uuid.UUID] = None
    live_share_token: Optional[str] = None
    live_share_url: Optional[str] = None
    trip_id: Optional[uuid.UUID] = None
    last_lat: Optional[float] = None
    last_lng: Optional[float] = None
    last_accuracy_m: Optional[float] = None
    last_location_updated_at: Optional[datetime] = None
    started_at: datetime
    ended_at: Optional[datetime] = None
    active_check_in: Optional[SafetyCheckInResponse] = None
    recent_events: Optional[List[SafetyModeEventResponse]] = None

    model_config = ConfigDict(from_attributes=True)


class SafetyModeStatusResponse(BaseModel):
    is_active: bool
    session: Optional[SafetyModeSessionResponse] = None
