import uuid
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field

class LiveShareCreate(BaseModel):
    duration_hours: int = Field(6, ge=1, le=72, description="Sharing duration in hours (1-72)")

class LiveShareResponse(BaseModel):
    id: uuid.UUID
    share_token: str
    share_url: str
    expires_at: datetime
    created_at: datetime
    is_revoked: bool

class LiveLocationUpdate(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(None, ge=0.0)
    speed_mps: Optional[float] = Field(None, ge=0.0)
    recorded_at: Optional[datetime] = None

class LiveLocationPublicResponse(BaseModel):
    session_id: uuid.UUID
    status: str  # "active" | "expired" | "revoked"
    traveller_name: str
    current_lat: Optional[float] = None
    current_lng: Optional[float] = None
    accuracy_m: Optional[float] = None
    speed_mps: Optional[float] = None
    last_updated_at: Optional[datetime] = None
    expires_at: datetime
    is_expired: bool
