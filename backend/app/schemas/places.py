from typing import Optional, List
from pydantic import BaseModel, Field


class NearbyPlace(BaseModel):
    id: str
    name: str
    type: str  # hospital, police, pharmacy
    lat: float
    lng: float
    distance_meters: float
    address: Optional[str] = None
    phone: Optional[str] = None
    opening_hours: Optional[str] = None
    is_open: Optional[bool] = Field(
        None,
        description="True if explicitly verified open by source (e.g. '24/7'). None if unverified by source. Never claimed open without source confirmation.",
    )


class NearbyPlacesResponse(BaseModel):
    places: List[NearbyPlace]
    count: int
    source: str = "openstreetmap_overpass"
    cached: bool = False
    is_stale: bool = False
