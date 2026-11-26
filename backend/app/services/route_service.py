import json
import logging
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional, Tuple
import httpx
from shapely.geometry import LineString, shape, mapping
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import redact_secrets
from app.schemas.hazard import GeoJSONGeometry
from app.schemas.route import (
    Coordinates,
    RouteRequest,
    RouteHazardDetail,
    RouteAlternative,
    RouteResponse,
)

logger = logging.getLogger(__name__)


class RouteConfigurationError(Exception):
    """Raised when OpenRouteService is not configured."""
    pass


class RouteService:
    """Service for computing alternative routes and evaluating hazard-aware safety scores."""

    def __init__(self):
        self.client_timeout = 10.0

    def is_configured(self) -> bool:
        return bool(settings.OPENROUTESERVICE_API_KEY and settings.OPENROUTESERVICE_API_KEY.strip())

    def fetch_routes_from_ors(
        self,
        origin: Coordinates,
        destination: Coordinates,
        alternatives: int = 3,
    ) -> List[Dict[str, Any]]:
        """
        Calls OpenRouteService directions API to obtain up to 3 driving routes.
        Returns a list of parsed raw route dicts with geometry, distance, and duration.
        """
        if not self.is_configured():
            raise RouteConfigurationError(
                "OpenRouteService is not configured. Missing OPENROUTESERVICE_API_KEY in environment."
            )

        base_url = settings.OPENROUTESERVICE_BASE_URL.rstrip("/")
        endpoint = f"{base_url}/v2/directions/driving-car/geojson"

        payload = {
            "coordinates": [
                [origin.lon, origin.lat],
                [destination.lon, destination.lat],
            ],
        }

        # ORS accepts alternative_routes target_count between 1 and 3
        if alternatives > 1:
            payload["alternative_routes"] = {
                "target_count": min(max(alternatives, 1), 3),
            }

        headers = {
            "Authorization": settings.OPENROUTESERVICE_API_KEY,
            "Content-Type": "application/json",
            "Accept": "application/json, application/geo+json",
        }

        try:
            with httpx.Client(timeout=self.client_timeout) as client:
                response = client.post(endpoint, json=payload, headers=headers)
                response.raise_for_status()
                data = response.json()
        except httpx.HTTPStatusError as exc:
            safe_text = redact_secrets(exc.response.text, extra_secrets=settings.OPENROUTESERVICE_API_KEY)
            logger.error(f"OpenRouteService API error {exc.response.status_code}: {safe_text}")
            raise RuntimeError(f"OpenRouteService request failed: HTTP {exc.response.status_code}")
        except Exception as exc:
            safe_err = redact_secrets(str(exc), extra_secrets=settings.OPENROUTESERVICE_API_KEY)
            logger.error(f"OpenRouteService connection error: {safe_err}")
            raise RuntimeError(f"OpenRouteService connection error: {safe_err}")

        return self._extract_features(data)

    def _extract_features(self, data: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Normalizes GeoJSON FeatureCollection or JSON response into a list of route dicts."""
        routes: List[Dict[str, Any]] = []

        if "features" in data and isinstance(data["features"], list):
            for feat in data["features"]:
                geom = feat.get("geometry", {})
                props = feat.get("properties", {})
                summary = props.get("summary", {})
                dist = summary.get("distance", 0.0)
                dur = summary.get("duration", 0.0)

                # Fallback if distance/duration inside segments
                if dist == 0.0 and "segments" in props:
                    for seg in props["segments"]:
                        dist += seg.get("distance", 0.0)
                        dur += seg.get("duration", 0.0)

                routes.append({
                    "geometry": geom,
                    "distance": float(dist),
                    "duration": float(dur),
                })
        elif "routes" in data and isinstance(data["routes"], list):
            for r in data["routes"]:
                geom = r.get("geometry")
                # If geometry is encoded polyline string or dict
                if isinstance(geom, dict):
                    geom_dict = geom
                else:
                    geom_dict = {"type": "LineString", "coordinates": []}
                summary = r.get("summary", {})
                routes.append({
                    "geometry": geom_dict,
                    "distance": float(summary.get("distance", 0.0)),
                    "duration": float(summary.get("duration", 0.0)),
                })

        return routes

    def find_hazards_along_route(
        self,
        db: Session,
        line_wkt: str,
        buffer_meters: int,
    ) -> List[RouteHazardDetail]:
        """
        Executes PostGIS ST_DWithin query to identify active hazards within buffer_meters of the route.
        """
        now_utc = datetime.now(timezone.utc)
        query = text("""
            SELECT id, type, severity, confidence, source, description,
                   ST_AsGeoJSON(geometry) AS geom_json,
                   ST_Distance(geometry::geography, ST_GeomFromText(:wkt, 4326)::geography) AS distance_meters
            FROM hazards
            WHERE archived_at IS NULL
              AND expires_at > :now_utc
              AND ST_DWithin(geometry::geography, ST_GeomFromText(:wkt, 4326)::geography, :buffer_m)
            ORDER BY distance_meters ASC;
        """)

        rows = db.execute(
            query,
            {
                "wkt": line_wkt,
                "now_utc": now_utc,
                "buffer_m": buffer_meters,
            }
        ).fetchall()

        hazard_details: List[RouteHazardDetail] = []
        for row in rows:
            geom_obj = None
            if row.geom_json:
                try:
                    geom_dict = json.loads(row.geom_json)
                    geom_obj = GeoJSONGeometry(**geom_dict)
                except Exception:
                    pass

            hazard_details.append(
                RouteHazardDetail(
                    id=str(row.id),
                    type=str(row.type),
                    severity=int(row.severity),
                    confidence=float(row.confidence),
                    description=row.description,
                    source=str(row.source),
                    distance_to_route_meters=round(float(row.distance_meters), 1) if row.distance_meters is not None else None,
                    geometry=geom_obj,
                )
            )

        return hazard_details

    def calculate_safety_score(
        self,
        hazards: List[RouteHazardDetail],
        distance_meters: float,
    ) -> Tuple[float, List[str]]:
        """
        Calculates a 0.0 - 10.0 safety score marked as an estimate.
        Rule: Missing data must never raise the score.
        Baseline is 10.0 for a clean path, reduced proportionally by hazard severity and proximity.
        """
        base_score = 10.0
        reasons: List[str] = []

        if not hazards:
            reasons.append("No active hazards reported within 200m buffer.")
            reasons.append("Base rating applied (caution advised on unmonitored local roads).")
            # Score cannot exceed base 10.0 under any circumstances
            return round(base_score, 1), reasons

        total_penalty = 0.0
        severe_count = 0
        moderate_count = 0

        for h in hazards:
            # Penalty calculation per hazard:
            # Severity 4 -> 3.5 pts
            # Severity 3 -> 2.2 pts
            # Severity 2 -> 1.2 pts
            # Severity 1 -> 0.6 pts
            weight = {4: 3.5, 3: 2.2, 2: 1.2, 1: 0.6}.get(h.severity, 0.8)
            conf_multiplier = max(min(h.confidence, 1.0), 0.5)
            penalty = weight * conf_multiplier
            total_penalty += penalty

            if h.severity >= 3:
                severe_count += 1
            else:
                moderate_count += 1

            dist_str = f"~{int(h.distance_to_route_meters)}m away" if h.distance_to_route_meters is not None else "nearby"
            reasons.append(
                f"{h.type.replace('_', ' ').capitalize()} (Severity {h.severity}/4, {dist_str}): -{penalty:.1f} pts"
            )

        # Missing data must never raise the score: score cannot be greater than base_score
        calculated_score = max(0.0, min(base_score, base_score - total_penalty))

        summary_note = (
            f"Detected {len(hazards)} hazard(s) along route ({severe_count} major/extreme, {moderate_count} moderate/minor)."
        )
        reasons.insert(0, summary_note)
        reasons.append("Safety score is an estimate based on active real-time reports; condition changes may occur.")

        return round(calculated_score, 1), reasons

    def plan_routes(
        self,
        db: Session,
        request: RouteRequest,
    ) -> RouteResponse:
        """
        Coordinates full route planning:
        1. Calls OpenRouteService for alternative routes.
        2. Queries PostGIS for hazards within 200m of each route geometry.
        3. Computes estimated safety score & reasons.
        4. Selects and marks recommended route.
        """
        raw_routes = self.fetch_routes_from_ors(
            origin=request.origin,
            destination=request.destination,
            alternatives=request.alternatives,
        )

        if not raw_routes:
            raise RuntimeError("No viable routes returned by routing provider.")

        buffer_meters = settings.ROUTE_HAZARD_BUFFER_METERS
        alternatives: List[RouteAlternative] = []

        for idx, r in enumerate(raw_routes):
            geom_dict = r.get("geometry", {})
            distance = r.get("distance", 0.0)
            duration = r.get("duration", 0.0)

            # Convert to Shapely LineString to produce WKT for PostGIS
            hazards_list: List[RouteHazardDetail] = []
            try:
                shapely_geom = shape(geom_dict)
                wkt = shapely_geom.wkt
                hazards_list = self.find_hazards_along_route(db, line_wkt=wkt, buffer_meters=buffer_meters)
            except Exception as geom_err:
                logger.warning(f"Failed to query hazards along route {idx} geometry: {geom_err}")

            safety_score, reasons = self.calculate_safety_score(
                hazards=hazards_list,
                distance_meters=distance,
            )

            geo_element = GeoJSONGeometry(
                type=geom_dict.get("type", "LineString"),
                coordinates=geom_dict.get("coordinates", []),
            )

            alternatives.append(
                RouteAlternative(
                    route_index=idx,
                    distance_meters=distance,
                    duration_seconds=duration,
                    geometry=geo_element,
                    hazards=hazards_list,
                    hazards_count=len(hazards_list),
                    safety_score=safety_score,
                    is_safety_score_estimate=True,
                    score_reasons=reasons,
                    is_recommended=False,
                )
            )

        # Select recommended route:
        # Highest safety score is primary; if within 0.1 of each other, lowest duration wins
        best_idx = 0
        best_score = -1.0
        best_duration = float("inf")

        for alt in alternatives:
            if alt.safety_score > best_score + 0.1:
                best_score = alt.safety_score
                best_duration = alt.duration_seconds
                best_idx = alt.route_index
            elif abs(alt.safety_score - best_score) <= 0.1:
                if alt.duration_seconds < best_duration:
                    best_score = alt.safety_score
                    best_duration = alt.duration_seconds
                    best_idx = alt.route_index

        alternatives[best_idx].is_recommended = True

        return RouteResponse(
            status="success",
            origin=request.origin,
            destination=request.destination,
            recommended_route_index=best_idx,
            routes=alternatives,
        )


route_service = RouteService()
