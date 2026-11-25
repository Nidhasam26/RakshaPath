import uuid
from datetime import datetime
from typing import Optional, Dict
from pydantic import BaseModel, ConfigDict, Field


class PoliceIncidentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sos_id: Optional[uuid.UUID] = None
    user_id: Optional[uuid.UUID] = None
    trip_id: Optional[uuid.UUID] = None
    incident_number: str
    lat: float
    lng: float
    severity: str
    status: str
    description: Optional[str] = None
    simulated: bool = True
    dispatched_unit: Optional[str] = None
    dispatched_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class PoliceStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(new|acknowledged|dispatched|resolved)$")
    dispatched_unit: Optional[str] = Field(None, max_length=128)


class PoliceAnalyticsResponse(BaseModel):
    total_incidents: int
    active_incidents: int
    resolved_incidents: int
    by_severity: Dict[str, int]
    by_status: Dict[str, int]
    average_response_time_minutes: float
