import uuid
import urllib.parse
from datetime import datetime
from typing import Optional, Any
from pydantic import BaseModel, Field, ConfigDict, model_validator, field_validator


class GuardianInvitationCreate(BaseModel):
    invitee_email: str = Field(..., max_length=255, description="Email address of family guardian")
    duration_days: int = Field(7, ge=1, le=30, description="Validity period of invitation link in days")
    can_view_live_location: bool = Field(True, description="Allow guardian to view live/last known trip coordinates")
    can_view_trips: bool = Field(True, description="Allow guardian to view shared active trips")
    can_receive_sos: bool = Field(True, description="Allow guardian to view SOS emergency alerts")

    @model_validator(mode="after")
    def clean_email(self):
        self.invitee_email = self.invitee_email.strip().lower()
        if "@" not in self.invitee_email or "." not in self.invitee_email:
            raise ValueError("A valid email address is required.")
        return self


class GuardianInvitationResponse(BaseModel):
    id: uuid.UUID
    traveller_id: uuid.UUID
    traveller_name: Optional[str] = None
    invitee_email: str
    status: str
    can_view_live_location: bool = True
    can_view_trips: bool = True
    can_receive_sos: bool = True
    expires_at: datetime
    created_at: datetime
    accepted_at: Optional[datetime] = None
    delivery_status: str = "manual_link"
    invitation_token: Optional[str] = None
    invitation_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class GuardianInvitationAccept(BaseModel):
    token: str = Field(..., min_length=4, description="Cryptographic invitation token")

    @field_validator("token", mode="before")
    @classmethod
    def sanitize_token(cls, v: Any) -> str:
        if not isinstance(v, str):
            return str(v)
        val = v.strip()
        # If client passed full URL e.g. http://localhost:5173/family?invite=<token>
        if "://" in val or "invite=" in val or "token=" in val or "/" in val:
            try:
                parsed = urllib.parse.urlparse(val if "://" in val else f"http://localhost/{val.lstrip('/')}")
                query_dict = urllib.parse.parse_qs(parsed.query)
                for param in ["invite", "token", "t", "code"]:
                    if param in query_dict and query_dict[param]:
                        return query_dict[param][0].strip()
                segments = [s for s in parsed.path.split("/") if s]
                if segments and segments[-1] not in ["family", "invite", "accept"]:
                    return segments[-1].strip()
            except Exception:
                pass
        return val.strip()


class GuardianRelationshipUpdate(BaseModel):
    can_view_live_location: Optional[bool] = None
    can_view_trips: Optional[bool] = None
    can_receive_sos: Optional[bool] = None


class GuardianRelationshipResponse(BaseModel):
    id: uuid.UUID
    traveller_id: uuid.UUID
    traveller_name: Optional[str] = None
    traveller_email: Optional[str] = None
    guardian_id: uuid.UUID
    guardian_name: Optional[str] = None
    guardian_email: Optional[str] = None
    status: str
    can_view_live_location: bool = True
    can_view_trips: bool = True
    can_receive_sos: bool = True
    created_at: datetime
    revoked_at: Optional[datetime] = None
    access_token: Optional[str] = None
    guardian_role: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class FamilySharedTripSummary(BaseModel):
    trip_id: uuid.UUID
    traveller_id: uuid.UUID
    traveller_name: str
    status: str
    started_at: datetime
    last_seen_at: Optional[datetime] = None
    location_status: str = "unavailable"
    origin_lat: Optional[float] = None
    origin_lng: Optional[float] = None
    last_lat: Optional[float] = None
    last_lng: Optional[float] = None
    destination_name: Optional[str] = None
    destination_lat: Optional[float] = None
    destination_lng: Optional[float] = None
    is_deviated: bool = False
    active_sos: bool = False

    model_config = ConfigDict(from_attributes=True)


class FamilySafetyAlertResponse(BaseModel):
    id: str
    alert_type: str
    traveller_id: uuid.UUID
    traveller_name: str
    trip_id: Optional[uuid.UUID] = None
    status: str
    lat: Optional[float] = None
    lng: Optional[float] = None
    location_status: str = "unavailable"
    created_at: datetime
    message: str
