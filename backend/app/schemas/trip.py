import uuid
from datetime import datetime
from typing import List, Optional, Dict, Any, Union
from pydantic import BaseModel, Field, ConfigDict, model_validator

from app.schemas.hazard import GeoJSONGeometry


class TripDestination(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0, description="Destination latitude")
    lng: float = Field(..., ge=-180.0, le=180.0, description="Destination longitude")
    name: Optional[str] = Field(None, max_length=255, description="Destination name or address")


class TripCreate(BaseModel):
    route: Union[GeoJSONGeometry, List[List[float]]] = Field(
        ...,
        description="Planned route GeoJSON LineString or list of [lon, lat] coordinates",
    )
    destination: TripDestination = Field(..., description="Destination point")
    origin_lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    origin_lng: Optional[float] = Field(None, ge=-180.0, le=180.0)

    @model_validator(mode="before")
    @classmethod
    def validate_route_format(cls, data: Any) -> Any:
        if isinstance(data, dict):
            route_val = data.get("route")
            if isinstance(route_val, list):
                data["route"] = GeoJSONGeometry(type="LineString", coordinates=route_val)
        return data


class TripLocationCreate(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0, description="Current latitude")
    lng: float = Field(..., ge=-180.0, le=180.0, description="Current longitude")
    speed_mps: Optional[float] = Field(None, ge=0.0, description="Speed in meters per second")
    recorded_at: Optional[datetime] = Field(None, description="Timestamp of client recording")


class TripLocationResponse(BaseModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    lat: float
    lng: float
    speed_mps: Optional[float] = None
    recorded_at: datetime

    model_config = ConfigDict(from_attributes=True)


class HazardAheadAlert(BaseModel):
    id: str
    type: str
    severity: int
    description: Optional[str] = None
    distance_meters: float


class LocationUpdateResponse(BaseModel):
    trip_id: uuid.UUID
    lat: float
    lng: float
    recorded_at: datetime
    is_deviated: bool = False
    deviation_meters: float = 0.0
    hazards_ahead: List[HazardAheadAlert] = Field(default_factory=list)
    missed_update_notice: Optional[str] = None


class TripResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    status: str
    route: GeoJSONGeometry
    started_at: datetime
    ended_at: Optional[datetime] = None
    last_seen_at: datetime
    last_lat: Optional[float] = None
    last_lng: Optional[float] = None
    destination_lat: Optional[float] = None
    destination_lng: Optional[float] = None
    destination_name: Optional[str] = None
    share_token: Optional[str] = None
    share_expires_at: Optional[datetime] = None
    recent_locations: Optional[List[TripLocationResponse]] = None

    model_config = ConfigDict(from_attributes=True)


class TripShareResponse(BaseModel):
    share_token: str
    share_url: str
    expires_at: datetime


class SharedTripPublicResponse(BaseModel):
    """Minimal public trip tracking response without sensitive user identity."""
    location: Optional[Dict[str, float]] = None
    progress: float = 0.0
    status: str
    last_updated: datetime
