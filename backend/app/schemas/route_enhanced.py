from typing import List, Optional, Any
from pydantic import BaseModel, Field, ConfigDict
from app.schemas.hazard import GeoJSONGeometry
from app.schemas.route import Coordinates, RouteHazardDetail


class GeocodeResult(BaseModel):
    display_name: str
    lat: float
    lon: float
    place_id: Optional[str] = None
    type: Optional[str] = None
    importance: Optional[float] = None
    address: Optional[dict] = None

    model_config = ConfigDict(populate_by_name=True)


class GeocodeSearchResponse(BaseModel):
    query: str
    results: List[GeocodeResult] = Field(default_factory=list)
    provider: str = "OpenStreetMap Nominatim"


class WeatherPoint(BaseModel):
    location_name: Optional[str] = None
    lat: float
    lon: float
    distance_along_route_km: float = 0.0
    estimated_arrival_offset_seconds: float = 0.0
    forecast_time: str
    temperature_c: float
    apparent_temperature_c: Optional[float] = None
    relative_humidity_pct: Optional[float] = None
    weather_code: int
    weather_description: str
    precipitation_mm: float = 0.0
    precipitation_probability_pct: Optional[float] = None
    wind_speed_kmh: float = 0.0
    wind_direction_deg: Optional[float] = None
    visibility_meters: Optional[float] = None
    risk_level: str = "low"  # low, moderate, severe
    risk_summary: Optional[str] = None


class RouteWeatherSummary(BaseModel):
    provider: str = "Open-Meteo API"
    timeline: List[WeatherPoint] = Field(default_factory=list)
    overall_weather_risk: str = "low"  # low, moderate, high, extreme
    advisories: List[str] = Field(default_factory=list)


class RouteStep(BaseModel):
    instruction: str
    distance_meters: float
    duration_seconds: float
    name: Optional[str] = None
    maneuver_type: Optional[str] = None
    location: List[float] = Field(default_factory=list)  # [lon, lat]


class RouteAlternativeEnhanced(BaseModel):
    route_index: int
    name: str = "Route"
    distance_meters: float
    duration_seconds: float
    geometry: GeoJSONGeometry
    hazards: List[RouteHazardDetail] = []
    hazards_count: int = 0
    safety_score: float = Field(..., ge=0.0, le=10.0)
    is_safety_score_estimate: bool = True
    score_reasons: List[str] = Field(default_factory=list)
    is_recommended: bool = False
    confidence_level: str = "Moderate"
    monitoring_coverage_pct: float = Field(0.0, ge=0.0, le=100.0)
    safety_assessment: str = "Unverified"
    hazard_severity_summary: dict = Field(default_factory=dict)
    via_towns: List[str] = Field(default_factory=list)
    steps: List[RouteStep] = Field(default_factory=list)
    weather_summary: Optional[RouteWeatherSummary] = None


class EnhancedRouteResponse(BaseModel):
    status: str = "success"
    origin: Coordinates
    destination: Coordinates
    origin_name: Optional[str] = None
    destination_name: Optional[str] = None
    recommended_route_index: int = 0
    routes: List[RouteAlternativeEnhanced]
