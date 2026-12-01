import uuid
from datetime import datetime
from typing import Optional, Dict, List, Any
from pydantic import BaseModel, ConfigDict, Field


class PoliceIncidentEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    incident_id: uuid.UUID
    event_type: str
    actor_name: Optional[str] = None
    details: Optional[str] = None
    created_at: datetime


class PoliceIncidentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sos_id: Optional[uuid.UUID] = None
    user_id: Optional[uuid.UUID] = None
    trip_id: Optional[uuid.UUID] = None
    incident_number: str
    incident_type: str = "sos"
    lat: float
    lng: float
    severity: str
    status: str
    description: Optional[str] = None
    simulated: bool = True
    traveller_name: Optional[str] = None
    traveller_email: Optional[str] = None
    dispatched_unit: Optional[str] = None
    dispatched_at: Optional[datetime] = None
    assigned_officer: Optional[str] = None
    assigned_at: Optional[datetime] = None
    acknowledged_at: Optional[datetime] = None
    acknowledged_by: Optional[str] = None
    investigation_notes: Optional[str] = None
    investigated_at: Optional[datetime] = None
    resolution_notes: Optional[str] = None
    resolved_by: Optional[str] = None
    resolved_at: Optional[datetime] = None
    reopened_at: Optional[datetime] = None
    reopened_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    events: List[PoliceIncidentEventResponse] = []


class PoliceStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(new|open|acknowledged|in_progress|under_investigation|dispatched|resolved|reopened)$")
    dispatched_unit: Optional[str] = Field(None, max_length=128)
    assigned_officer: Optional[str] = Field(None, max_length=128)
    notes: Optional[str] = None


class PoliceAssignRequest(BaseModel):
    assigned_officer: str = Field(..., min_length=1, max_length=128, description="Name or badge of assigned police personnel")


class PoliceAcknowledgeRequest(BaseModel):
    acknowledged_by: Optional[str] = Field(None, max_length=128, description="Identifier of the operator/officer acknowledging the incident")


class PoliceInvestigateRequest(BaseModel):
    investigation_notes: str = Field(..., min_length=2, description="Actionable investigative findings or field status update")
    assigned_officer: Optional[str] = Field(None, max_length=128, description="Officer performing the investigation")


class PoliceResolveRequest(BaseModel):
    resolution_notes: str = Field(..., min_length=2, description="Comprehensive closing summary explaining the incident outcome")
    resolved_by: Optional[str] = Field(None, max_length=128, description="Officer closing the incident")


class PoliceReopenRequest(BaseModel):
    reopen_reason: str = Field(..., min_length=2, description="Reason for reopening the resolved incident")
    reopened_by: Optional[str] = Field(None, max_length=128, description="Officer reopening the incident")


class TravellerSafetyOverviewItem(BaseModel):
    user_id: uuid.UUID
    name: str
    email: str
    status: str  # "SOS Active" | "Incident Open" | "Location Sharing Active" | "No Active Alert" | "Location Unavailable"
    has_active_sos: bool = False
    has_open_incident: bool = False
    has_active_trip: bool = False
    has_live_share: bool = False
    active_incident_number: Optional[str] = None
    last_known_lat: Optional[float] = None
    last_known_lng: Optional[float] = None
    last_updated_at: Optional[datetime] = None


class TravellerSafetyOverviewResponse(BaseModel):
    total_registered_travellers: int
    active_journeys: int
    active_sos_incidents: int
    open_incidents: int
    resolved_incidents: int
    active_location_shares: int
    traveller_safety_list: List[TravellerSafetyOverviewItem]


class PoliceIncidentReportResponse(BaseModel):
    incident_id: uuid.UUID
    incident_number: str
    incident_type: str
    severity: str
    status: str
    description: Optional[str] = None
    traveller_name: Optional[str] = None
    traveller_email: Optional[str] = None
    location: Dict[str, Any]
    reported_at: datetime
    acknowledged_at: Optional[datetime] = None
    acknowledged_by: Optional[str] = None
    assigned_officer: Optional[str] = None
    assigned_at: Optional[datetime] = None
    investigated_at: Optional[datetime] = None
    investigation_notes: Optional[str] = None
    resolved_at: Optional[datetime] = None
    resolved_by: Optional[str] = None
    resolution_notes: Optional[str] = None
    duration_to_resolve_minutes: Optional[float] = None
    timeline: List[PoliceIncidentEventResponse]


class PoliceAnalyticsResponse(BaseModel):
    total_incidents: int
    active_incidents: int
    resolved_incidents: int
    by_severity: Dict[str, int]
    by_status: Dict[str, int]
    average_response_time_minutes: float
