from datetime import datetime
from typing import List, Optional, Any, Union, Dict
from pydantic import BaseModel, Field, ConfigDict, model_validator
from app.schemas.hazard import GeoJSONGeometry


class Coordinates(BaseModel):
    lat: float = Field(..., description="Latitude (-90 to 90)", ge=-90.0, le=90.0)
    lon: float = Field(..., description="Longitude (-180 to 180)", ge=-180.0, le=180.0)

    model_config = ConfigDict(populate_by_name=True)


class RouteRequest(BaseModel):
    origin: Coordinates = Field(..., description="Starting point coordinates {lat, lon}")
    destination: Coordinates = Field(..., description="Destination point coordinates {lat, lon}")
    alternatives: int = Field(3, ge=1, le=3, description="Maximum number of alternative routes to request (up to 3)")
    allow_fallback: bool = Field(False, description="Allow geometric routing fallback if third-party routing provider is unconfigured")

    @model_validator(mode="before")
    @classmethod
    def parse_flexible_coordinates(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for field in ("origin", "destination"):
                val = data.get(field)
                if isinstance(val, (list, tuple)) and len(val) >= 2:
                    # [lon, lat] or [lat, lon] - assume GeoJSON [lon, lat]
                    data[field] = {"lon": float(val[0]), "lat": float(val[1])}
                elif isinstance(val, dict):
                    lat = val.get("lat", val.get("latitude"))
                    lon = val.get("lon", val.get("longitude", val.get("lng")))
                    if lat is not None and lon is not None:
                        data[field] = {"lat": float(lat), "lon": float(lon)}
        return data


class RouteHazardDetail(BaseModel):
    id: str
    type: str
    severity: int
    confidence: float
    description: Optional[str] = None
    source: str
    distance_to_route_meters: Optional[float] = None
    geometry: Optional[GeoJSONGeometry] = None
    created_at: Optional[datetime] = None
    is_stale: bool = False


class RouteAlternative(BaseModel):
    route_index: int
    distance_meters: float
    duration_seconds: float
    geometry: GeoJSONGeometry
    hazards: List[RouteHazardDetail] = []
    hazards_count: int = 0
    safety_score: float = Field(..., ge=0.0, le=10.0, description="Estimated safety rating from 0.0 (high risk) to 10.0 (safe)")
    is_safety_score_estimate: bool = Field(True, description="Safety scores are automated estimates based on detected hazards and reports")
    score_reasons: List[str] = Field(default_factory=list, description="Explanations and factors influencing the safety score")
    is_recommended: bool = False
    confidence_level: str = "Moderate"
    monitoring_coverage_pct: float = Field(0.0, ge=0.0, le=100.0)
    safety_assessment: str = "Unverified"
    hazard_severity_summary: Dict[str, int] = Field(default_factory=dict)


class RouteResponse(BaseModel):
    status: str = "success"
    origin: Coordinates
    destination: Coordinates
    recommended_route_index: int = 0
    routes: List[RouteAlternative]
