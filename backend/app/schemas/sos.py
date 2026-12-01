import uuid
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field


class SOSCreate(BaseModel):
    lat: Optional[float] = Field(None, ge=-90.0, le=90.0, description="Latitude. If omitted, uses active trip location if available.")
    lng: Optional[float] = Field(None, ge=-180.0, le=180.0, description="Longitude. If omitted, uses active trip location if available.")
    accuracy_m: Optional[float] = Field(None, ge=0.0, description="Optional GPS horizontal accuracy in meters.")
    recorded_at: Optional[datetime] = Field(None, description="Optional client timestamp when GPS coordinates were captured.")
    note: Optional[str] = Field(None, max_length=500, description="Optional distress note or situation description.")
    channel: str = Field("online", description="Channel of alert ('online' or 'sms').")
    idempotency_key: Optional[str] = Field(None, max_length=64, description="Optional client-generated key to prevent duplicate submissions.")


class SOSCancelRequest(BaseModel):
    reason: Optional[str] = Field(None, max_length=255, description="Cancellation reason.")


class SOSResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    trip_id: Optional[uuid.UUID] = None
    lat: float
    lng: float
    location_available: bool = True
    location_source: str = "gps"
    channel: str
    status: str  # prepared, queued, sent, delivery_confirmed, failed, cancelled
    failure_reason: Optional[str] = None
    twilio_message_sid: Optional[str] = None
    contacts_notified_count: int = 0
    queued_contacts_count: int = 0
    created_at: datetime
    cancelled_at: Optional[datetime] = None
    closed_at: Optional[datetime] = None
    note: Optional[str] = None
    idempotency_key: Optional[str] = None
    police_incident_id: Optional[uuid.UUID] = None
    police_incident_number: Optional[str] = None


class TwilioCallbackResponse(BaseModel):
    status: str
    message_sid: str
    delivery_status: str
