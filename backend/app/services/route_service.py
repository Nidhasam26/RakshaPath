import json
import logging
import math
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
from app.schemas.route_enhanced import (
    RouteStep,
    RouteAlternativeEnhanced,
    EnhancedRouteResponse,
    RouteWeatherSummary,
)
from app.services.weather_route_service import weather_route_service

logger = logging.getLogger(__name__)


class RouteConfigurationError(Exception):
    """Raised when OpenRouteService is not configured."""
    pass


class SafetyScoreResult(tuple):
    """
    Result tuple representing safety score output.
    Inherits from tuple(score, reasons) for 100% backwards compatibility with callers
    expecting `score, reasons = calculate_safety_score(...)`, while exposing rich attributes:
    - score: float (0.0 to 10.0)
    - reasons: List[str]
    - safety_assessment: str
    - severity_summary: Dict[str, int]
    - confidence_level: str
    - monitoring_coverage_pct: float
    """

    def __new__(
        cls,
        score: float,
        reasons: List[str],
        safety_assessment: str = "Unverified",
        severity_summary: Optional[Dict[str, int]] = None,
        confidence_level: str = "Moderate",
        monitoring_coverage_pct: float = 0.0,
    ):
        return super().__new__(cls, (score, reasons))

    def __init__(
        self,
        score: float,
        reasons: List[str],
        safety_assessment: str = "Unverified",
        severity_summary: Optional[Dict[str, int]] = None,
        confidence_level: str = "Moderate",
        monitoring_coverage_pct: float = 0.0,
    ):
        self.score = score
        self.reasons = reasons
        self.safety_assessment = safety_assessment
        self.severity_summary = severity_summary or {}
        self.confidence_level = confidence_level
        self.monitoring_coverage_pct = monitoring_coverage_pct


class RouteService:
    """Service for computing alternative routes and evaluating hazard-aware safety scores with confidence modeling."""

    def __init__(self):
        self.client_timeout = 25.0

    def is_configured(self) -> bool:
        return bool(settings.OPENROUTESERVICE_API_KEY and settings.OPENROUTESERVICE_API_KEY.strip())

    @staticmethod
    def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        r = 6371000.0  # Earth radius in meters
        phi1 = math.radians(lat1)
        phi2 = math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dlam = math.radians(lon2 - lon1)
        a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
        c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
        return r * c

    def _generate_fallback_routes(
        self,
        origin: Coordinates,
        destination: Coordinates,
        alternatives: int = 3,
    ) -> List[Dict[str, Any]]:
        straight_dist = self._haversine_meters(origin.lat, origin.lon, destination.lat, destination.lon)
        straight_dist = max(straight_dist, 50.0)

        routes: List[Dict[str, Any]] = []
        alt_count = min(max(alternatives, 1), 3)

        offsets = [0.0, 0.003, -0.003]
        multipliers = [1.25, 1.35, 1.45]
        speed_mps = 8.5

        for i in range(alt_count):
            factor = multipliers[i]
            dist_m = straight_dist * factor
            dur_s = dist_m / speed_mps
            offset = offsets[i]

            coords = []
            steps = 6
            for s in range(steps + 1):
                t = s / float(steps)
                interp_lat = origin.lat + t * (destination.lat - origin.lat)
                interp_lon = origin.lon + t * (destination.lon - origin.lon)
                curve = math.sin(t * math.pi) * offset
                coords.append([round(interp_lon + curve, 6), round(interp_lat + curve * 0.8, 6)])

            routes.append({
                "geometry": {
                    "type": "LineString",
                    "coordinates": coords,
                },
                "distance": round(dist_m, 1),
                "duration": round(dur_s, 1),
                "steps": [],
                "name": f"Route Option {i+1}",
            })

        return routes

    def fetch_routes_from_osrm(
        self,
        origin: Coordinates,
        destination: Coordinates,
        alternatives: int = 3,
    ) -> List[Dict[str, Any]]:
        """
        Calls public OSRM driving API to obtain real road network route geometry,
        actual road distance in meters, steps, and travel duration in seconds based on road network speed limits.
        """
        alt_param = "true" if alternatives > 1 else "false"
        url = (
            f"https://router.project-osrm.org/route/v1/driving/"
            f"{origin.lon},{origin.lat};{destination.lon},{destination.lat}"
            f"?overview=full&geometries=geojson&steps=true&alternatives={alt_param}"
        )
        headers = {
            "User-Agent": "RakshaPath/2.0 (Safety Navigation Platform; https://github.com/rakshapath)",
            "Accept": "application/json",
        }

        try:
            with httpx.Client(timeout=self.client_timeout) as client:
                response = client.get(url, headers=headers)
                response.raise_for_status()
                data = response.json()
        except httpx.HTTPStatusError as exc:
            logger.error(f"OSRM API request failed with HTTP {exc.response.status_code}")
            raise RuntimeError(f"OSRM routing request failed: HTTP {exc.response.status_code}")
        except Exception as exc:
            logger.error(f"OSRM connection error: {exc}")
            raise RuntimeError(f"OSRM connection error: {exc}")

        if data.get("code") != "Ok" or not data.get("routes"):
            raise RuntimeError(f"OSRM routing provider returned: {data.get('code', 'No routes found')}")

        return self._extract_features(data)

    def fetch_routes(
        self,
        origin: Coordinates,
        destination: Coordinates,
        alternatives: int = 3,
        allow_fallback: bool = False,
    ) -> List[Dict[str, Any]]:
        """
        Obtains real road-following route alternatives:
        1. Queries OpenRouteService if API key is configured.
        2. Queries OSRM road network routing engine (real OpenStreetMap road network).
        3. Never returns fake straight-line routes in live mode.
        """
        if self.is_configured():
            try:
                return self.fetch_routes_from_ors(origin, destination, alternatives, allow_fallback=False)
            except Exception as ors_err:
                logger.warning(f"OpenRouteService failed, falling back to OSRM real road engine: {ors_err}")

        try:
            return self.fetch_routes_from_osrm(origin, destination, alternatives)
        except RouteConfigurationError:
            raise
        except Exception as osrm_err:
            logger.error(f"OSRM road routing failed: {osrm_err}")
            if allow_fallback and settings.DEMO_MODE:
                logger.warning("All road routing engines failed; using demo corridor fallback in DEMO_MODE.")
                return self._generate_fallback_routes(origin, destination, alternatives)
            raise RuntimeError(f"Real road routing could not be calculated between these coordinates: {osrm_err}")

    def fetch_routes_from_ors(
        self,
        origin: Coordinates,
        destination: Coordinates,
        alternatives: int = 3,
        allow_fallback: bool = False,
    ) -> List[Dict[str, Any]]:
        if not self.is_configured():
            if allow_fallback:
                logger.info("OpenRouteService API key not configured; using geometric routing fallback.")
                return self._generate_fallback_routes(origin, destination, alternatives)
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
            "instructions": True,
        }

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
        """Normalizes GeoJSON FeatureCollection or JSON response into a list of route dicts with step instructions."""
        routes: List[Dict[str, Any]] = []

        if "features" in data and isinstance(data["features"], list):
            for feat in data["features"]:
                geom = feat.get("geometry", {})
                props = feat.get("properties", {})
                summary = props.get("summary", {})
                dist = summary.get("distance", 0.0)
                dur = summary.get("duration", 0.0)

                steps_list: List[Dict[str, Any]] = []
                if "segments" in props:
                    for seg in props["segments"]:
                        if dist == 0.0:
                            dist += seg.get("distance", 0.0)
                            dur += seg.get("duration", 0.0)
                        for step in seg.get("steps", []):
                            steps_list.append({
                                "instruction": step.get("instruction", "Continue on road"),
                                "distance_meters": float(step.get("distance", 0.0)),
                                "duration_seconds": float(step.get("duration", 0.0)),
                                "name": step.get("name", ""),
                                "maneuver_type": str(step.get("type", "")),
                                "location": [],
                            })

                routes.append({
                    "geometry": geom,
                    "distance": float(dist),
                    "duration": float(dur),
                    "steps": steps_list,
                    "name": props.get("name") or "Main Highway Route",
                })
        elif "routes" in data and isinstance(data["routes"], list):
            for idx, r in enumerate(data["routes"]):
                geom = r.get("geometry")
                geom_dict = geom if isinstance(geom, dict) else {"type": "LineString", "coordinates": []}
                summary = r.get("summary", {})
                dist = r.get("distance") if r.get("distance") is not None else summary.get("distance", 0.0)
                dur = r.get("duration") if r.get("duration") is not None else summary.get("duration", 0.0)

                steps_list: List[Dict[str, Any]] = []
                major_road_names = []
                for leg in r.get("legs", []):
                    for step in leg.get("steps", []):
                        maneuver = step.get("maneuver", {})
                        m_type = maneuver.get("type", "turn")
                        m_mod = maneuver.get("modifier", "")
                        st_name = step.get("name") or "Unnamed road"
                        if st_name and st_name != "Unnamed road" and st_name not in major_road_names:
                            major_road_names.append(st_name)

                        instr = f"{m_type.capitalize()} {m_mod}".strip()
                        if st_name:
                            instr += f" onto {st_name}"

                        steps_list.append({
                            "instruction": instr,
                            "distance_meters": float(step.get("distance", 0.0)),
                            "duration_seconds": float(step.get("duration", 0.0)),
                            "name": st_name,
                            "maneuver_type": m_type,
                            "location": maneuver.get("location", []),
                        })

                route_title = " / ".join(major_road_names[:2]) if major_road_names else f"Route Alternative {idx+1}"
                routes.append({
                    "geometry": geom_dict,
                    "distance": float(dist),
                    "duration": float(dur),
                    "steps": steps_list,
                    "name": route_title,
                    "via_towns": major_road_names[:4],
                })

        return routes

    def find_hazards_along_route(
        self,
        db: Session,
        line_wkt: str,
        buffer_meters: int,
    ) -> List[RouteHazardDetail]:
        """
        Executes PostGIS ST_DWithin query to identify active hazards within buffer_meters of the route,
        capturing created_at and evaluating report freshness.
        """
        now_utc = datetime.now(timezone.utc)
        query = text("""
            SELECT id, type, severity, confidence, source, description, created_at,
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
        seen_ids = set()
        for row in rows:
            if row.id in seen_ids:
                continue
            seen_ids.add(row.id)

            geom_obj = None
            if row.geom_json:
                try:
                    geom_dict = json.loads(row.geom_json)
                    geom_obj = GeoJSONGeometry(**geom_dict)
                except Exception:
                    pass

            # Stale report evaluation: reports older than 6 hours are considered stale
            is_stale = False
            created_at_dt = row.created_at
            if created_at_dt:
                if created_at_dt.tzinfo is None:
                    created_at_dt = created_at_dt.replace(tzinfo=timezone.utc)
                age_hours = (now_utc - created_at_dt).total_seconds() / 3600.0
                if age_hours > 6.0:
                    is_stale = True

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
                    created_at=created_at_dt,
                    is_stale=is_stale,
                )
            )

        return hazard_details

    def calculate_monitoring_coverage(
        self,
        db: Session,
        coordinates: List[List[float]],
        total_distance_meters: float,
        weather_summary: Optional[RouteWeatherSummary] = None,
    ) -> Tuple[float, str, List[str]]:
        """
        Calculates route monitoring coverage percentage (0.0 to 100.0) and assigns confidence level:
        - 'High': >= 70% coverage, full weather sampling, active monitoring infrastructure.
        - 'Moderate': 30% to 69% coverage, partial monitoring or weather coverage.
        - 'Low — Unmonitored': < 30% coverage or no active monitoring sources along route corridor.
        Returns: (coverage_pct, confidence_level, coverage_notes)
        """
        if not coordinates:
            return 0.0, "Low — Unmonitored", ["No route coordinates available to evaluate monitoring coverage."]

        n = len(coordinates)
        sample_indices = [int(i * (n - 1) / 11) for i in range(12)] if n >= 12 else list(range(n))
        unique_indices = []
        for idx in sample_indices:
            if idx not in unique_indices:
                unique_indices.append(idx)

        total_samples = len(unique_indices)
        if total_samples == 0:
            return 0.0, "Low — Unmonitored", ["Insufficient route polyline coordinates."]

        hazard_monitored_samples = 0
        weather_monitored_samples = 0

        center_lat = getattr(settings, "INGESTION_CENTER_LAT", 12.9716)
        center_lon = getattr(settings, "INGESTION_CENTER_LON", 77.5946)
        radius_m = getattr(settings, "INGESTION_RADIUS_KM", 20.0) * 1000.0

        weather_points = weather_summary.timeline if weather_summary else []

        for idx in unique_indices:
            lon, lat = coordinates[idx][0], coordinates[idx][1]

            # 1. Check if within active municipal ingestion hub
            dist_to_hub = self._haversine_meters(lat, lon, center_lat, center_lon)
            is_hazard_monitored = dist_to_hub <= radius_m

            # 2. Check if near any active hazard in DB within 25 km
            if not is_hazard_monitored:
                try:
                    pt_wkt = f"POINT({lon} {lat})"
                    query = text("""
                        SELECT 1 FROM hazards
                        WHERE archived_at IS NULL
                          AND ST_DWithin(geometry::geography, ST_GeomFromText(:pt_wkt, 4326)::geography, 25000)
                        LIMIT 1;
                    """)
                    row = db.execute(query, {"pt_wkt": pt_wkt}).fetchone()
                    if row:
                        is_hazard_monitored = True
                except Exception:
                    pass

            if is_hazard_monitored:
                hazard_monitored_samples += 1

            # 3. Check weather sampling proximity (within 80 km of a weather point)
            is_weather_monitored = False
            for wp in weather_points:
                if self._haversine_meters(lat, lon, wp.lat, wp.lon) <= 80000.0:
                    is_weather_monitored = True
                    break
            if is_weather_monitored:
                weather_monitored_samples += 1

        hazard_cov_pct = (hazard_monitored_samples / total_samples) * 100.0
        weather_cov_pct = (weather_monitored_samples / total_samples) * 100.0 if weather_summary else 0.0

        # Composite coverage: 65% weight on road hazard monitoring, 35% on weather observations
        composite_cov = round(0.65 * hazard_cov_pct + 0.35 * weather_cov_pct, 1)

        coverage_notes: List[str] = []
        if composite_cov >= 70.0:
            confidence_level = "High"
            coverage_notes.append("High confidence: Comprehensive monitoring coverage across corridor with active road & weather sensors.")
        elif composite_cov >= 30.0:
            confidence_level = "Moderate"
            coverage_notes.append("Moderate confidence: Partial monitoring coverage. Major hubs monitored, but rural sections lack continuous feeds.")
        else:
            confidence_level = "Low — Unmonitored"
            coverage_notes.append("Low confidence — Unmonitored corridor: Over 70% of this journey lacks active road hazard or sensor feeds.")

        if not weather_summary or weather_cov_pct == 0.0:
            coverage_notes.append("Weather information unavailable: Atmospheric driving conditions unverified.")

        return composite_cov, confidence_level, coverage_notes

    def calculate_safety_score(
        self,
        hazards: List[RouteHazardDetail],
        distance_meters: float = 0.0,
        monitoring_coverage_pct: float = 50.0,
        confidence_level: str = "Moderate",
        weather_summary: Optional[RouteWeatherSummary] = None,
    ) -> SafetyScoreResult:
        """
        Calculates a realistic, transparent safety score (0.0 to 10.0), safety assessment label,
        explanation of risk factors, and hazard severity breakdown.

        Core Rules:
        - Absence of hazards on unmonitored roads NEVER implies maximum safety.
        - Missing weather is never silently treated as safe weather.
        - Fresh vs stale hazard reports are distinguished.
        - Road closures severely penalize safety.
        """
        reasons: List[str] = []
        severity_summary = {"critical": 0, "major": 0, "moderate": 0, "minor": 0}

        has_closure = False
        total_hazard_penalty = 0.0

        for h in hazards:
            h_type_norm = h.type.lower()
            is_closure = "closure" in h_type_norm or "blocked" in h_type_norm
            if is_closure or h.severity == 4:
                severity_summary["critical"] += 1
            elif h.severity == 3:
                severity_summary["major"] += 1
            elif h.severity == 2:
                severity_summary["moderate"] += 1
            else:
                severity_summary["minor"] += 1

            if is_closure:
                has_closure = True

            weight = {4: 3.8, 3: 2.4, 2: 1.3, 1: 0.6}.get(h.severity, 0.8)
            conf_multiplier = max(min(h.confidence, 1.0), 0.5)

            freshness_multiplier = 0.6 if getattr(h, "is_stale", False) else 1.0
            freshness_tag = " [STALE REPORT]" if getattr(h, "is_stale", False) else ""

            dist_factor = 1.0
            dist_m = getattr(h, "distance_to_route_meters", None)
            if dist_m is not None:
                if dist_m <= 100:
                    dist_factor = 1.0
                elif dist_m <= 500:
                    dist_factor = 0.85
                else:
                    dist_factor = 0.70

            penalty = weight * conf_multiplier * freshness_multiplier * dist_factor
            if is_closure:
                penalty += 3.5

            total_hazard_penalty += penalty

            source_label = f"[{h.source.upper()}]" if h.source else ""
            dist_str = f"~{int(dist_m)}m away" if dist_m is not None else "on corridor"
            reasons.append(
                f"{source_label} {h.type.replace('_', ' ').capitalize()} (Severity {h.severity}/4, {dist_str}{freshness_tag}): -{penalty:.1f} pts"
            )

        # Weather factor impact
        weather_penalty = 0.0
        if weather_summary and weather_summary.overall_weather_risk:
            w_risk = weather_summary.overall_weather_risk.lower()
            if "severe" in w_risk or "extreme" in w_risk:
                weather_penalty = 2.5
                reasons.append("Severe weather advisory: High atmospheric risk (thunderstorm/blizzard/gale) detected along journey (-2.5 pts).")
            elif "high" in w_risk:
                weather_penalty = 1.5
                reasons.append("High weather advisory: Heavy rain showers or strong crosswinds expected (-1.5 pts).")
            elif "moderate" in w_risk:
                weather_penalty = 0.6
                reasons.append("Moderate weather advisory: Reduced road traction or patchy fog along corridor (-0.6 pts).")
            else:
                reasons.append("Favorable weather conditions: Clear or mild weather along monitored corridor.")
        else:
            weather_penalty = 1.0
            reasons.append("Weather information unavailable: Atmospheric driving conditions could not be verified (-1.0 pt).")

        # Baseline score and maximum score cap based on confidence & monitoring evidence
        if confidence_level == "High":
            base_potential = 9.8
            max_cap = 9.5
            if not hazards:
                reasons.insert(0, "No active reported hazards found along fully monitored corridor.")
        elif confidence_level == "Moderate":
            base_potential = 8.6
            max_cap = 8.0
            if not hazards:
                reasons.insert(0, "No active reported hazards found in corridor.")
            reasons.append("Partial monitoring coverage: Highway segments outside major hubs lack continuous incident feeds.")
        else:  # Low — Unmonitored
            base_potential = 7.0
            max_cap = 6.5
            if not hazards:
                reasons.insert(0, "No reported hazards found in corridor.")
            reasons.append("Limited monitoring coverage: Over 70% of this corridor is unmonitored by live road sensors.")
            reasons.append("CRITICAL: Low confidence — Absence of reported hazards does NOT indicate safe road conditions.")

        calculated_score = base_potential - total_hazard_penalty - weather_penalty
        final_score = max(0.0, min(max_cap, calculated_score))

        # Road closure override
        if has_closure:
            final_score = min(2.5, final_score)
            reasons.insert(0, "CRITICAL WARNING: Route intersects a confirmed or reported road closure. Alternative strongly advised.")

        final_score = round(final_score, 1)

        # Safety assessment categorization
        if has_closure:
            safety_assessment = "Severe Danger — Road Blocked"
        elif confidence_level == "Low — Unmonitored":
            if final_score >= 5.5:
                safety_assessment = "Unverified Corridor"
            else:
                safety_assessment = "High Risk (Unmonitored)"
        elif confidence_level == "Moderate":
            if final_score >= 7.5:
                safety_assessment = "Caution Advised — Partial Monitoring"
            elif final_score >= 5.0:
                safety_assessment = "Elevated Risk — Moderate Confidence"
            else:
                safety_assessment = "High Danger — Active Hazards"
        else:  # High Confidence
            if final_score >= 8.5:
                safety_assessment = "Verified Low Risk"
            elif final_score >= 7.0:
                safety_assessment = "Caution Advised — Minor Hazards"
            elif final_score >= 4.5:
                safety_assessment = "Elevated Risk — Active Hazards"
            else:
                safety_assessment = "High Danger — Severe Hazards"

        reasons.append(f"Confidence Level: {confidence_level} ({monitoring_coverage_pct}% monitoring coverage).")
        reasons.append("Estimated Safety Score — based on available real-time evidence, road network, and weather data.")

        return SafetyScoreResult(
            score=final_score,
            reasons=reasons,
            safety_assessment=safety_assessment,
            severity_summary=severity_summary,
            confidence_level=confidence_level,
            monitoring_coverage_pct=monitoring_coverage_pct,
        )

    def plan_routes(
        self,
        db: Session,
        request: RouteRequest,
        allow_fallback: bool = False,
    ) -> EnhancedRouteResponse:
        """
        Coordinates full intercity route planning:
        1. Calls routing engine (OSRM / OpenRouteService) for real road-following alternative geometries and steps.
        2. Queries PostGIS for hazards within the route corridor (dynamic buffer).
        3. Retrieves weather timeline across sample points along the route.
        4. Calculates route monitoring coverage and assigns confidence level.
        5. Computes estimated safety score & transparent reasons.
        6. Selects and marks recommended route based on safety, confidence, and duration.
        """
        effective_fallback = bool(getattr(request, "allow_fallback", False) or allow_fallback)
        raw_routes = self.fetch_routes(
            origin=request.origin,
            destination=request.destination,
            alternatives=request.alternatives,
            allow_fallback=effective_fallback,
        )

        if not raw_routes:
            raise RuntimeError("No viable routes returned by routing provider.")

        alternatives: List[RouteAlternativeEnhanced] = []

        for idx, r in enumerate(raw_routes):
            geom_dict = r.get("geometry", {})
            distance = r.get("distance", 0.0)
            duration = r.get("duration", 0.0)
            raw_steps = r.get("steps", [])
            route_name = r.get("name") or f"Highway Route {idx+1}"
            via_towns = r.get("via_towns", [])
            coords_list = geom_dict.get("coordinates", [])

            # Dynamic corridor buffer for intercity routes
            dist_km = distance / 1000.0
            buffer_meters = min(1500, max(250, int(dist_km * 1.5)))

            hazards_list: List[RouteHazardDetail] = []
            try:
                shapely_geom = shape(geom_dict)
                wkt = shapely_geom.wkt
                hazards_list = self.find_hazards_along_route(db, line_wkt=wkt, buffer_meters=buffer_meters)
            except Exception as geom_err:
                logger.warning(f"Failed to query hazards along route {idx} geometry: {geom_err}")

            # Weather intelligence along route
            weather_summary = None
            try:
                weather_summary = weather_route_service.get_route_weather_summary(
                    coordinates=coords_list,
                    total_duration_seconds=duration,
                    total_distance_meters=distance,
                    names_lookup=via_towns,
                )
            except Exception as w_err:
                logger.warning(f"Weather intelligence computation error: {w_err}")

            # Calculate route monitoring coverage & confidence level
            coverage_pct, confidence_level, coverage_notes = self.calculate_monitoring_coverage(
                db=db,
                coordinates=coords_list,
                total_distance_meters=distance,
                weather_summary=weather_summary,
            )

            score_res = self.calculate_safety_score(
                hazards=hazards_list,
                distance_meters=distance,
                monitoring_coverage_pct=coverage_pct,
                confidence_level=confidence_level,
                weather_summary=weather_summary,
            )
            safety_score = score_res.score
            safety_assessment = score_res.safety_assessment
            reasons = score_res.reasons
            severity_summary = score_res.severity_summary

            all_reasons = reasons + [note for note in coverage_notes if note not in reasons]

            geo_element = GeoJSONGeometry(
                type=geom_dict.get("type", "LineString"),
                coordinates=coords_list,
            )

            formatted_steps = [
                RouteStep(
                    instruction=s.get("instruction", "Continue"),
                    distance_meters=float(s.get("distance_meters", 0.0)),
                    duration_seconds=float(s.get("duration_seconds", 0.0)),
                    name=s.get("name"),
                    maneuver_type=s.get("maneuver_type"),
                    location=s.get("location", []),
                )
                for s in raw_steps
            ]

            alternatives.append(
                RouteAlternativeEnhanced(
                    route_index=idx,
                    name=route_name,
                    distance_meters=distance,
                    duration_seconds=duration,
                    geometry=geo_element,
                    hazards=hazards_list,
                    hazards_count=len(hazards_list),
                    safety_score=safety_score,
                    is_safety_score_estimate=True,
                    score_reasons=all_reasons,
                    is_recommended=False,
                    confidence_level=confidence_level,
                    monitoring_coverage_pct=coverage_pct,
                    safety_assessment=safety_assessment,
                    hazard_severity_summary=severity_summary,
                    via_towns=via_towns,
                    steps=formatted_steps,
                    weather_summary=weather_summary,
                )
            )

        # Select recommended route:
        # Rule 1: Never recommend a route with a confirmed road closure unless all alternatives are closed.
        # Rule 2: Never automatically recommend an unmonitored route solely because it has 0 reported hazards.
        # Rule 3: Balance safety score, confidence level, and travel duration.
        best_idx = 0
        best_composite = -100.0
        best_duration = float("inf")

        for alt in alternatives:
            has_closure = any("closure" in h.type.lower() or "blocked" in h.type.lower() for h in alt.hazards)
            if has_closure:
                score_weight = 0.0
            else:
                score_weight = alt.safety_score

            # Confidence weighting bonus: High confidence gets +0.5 recommendation credit, Low gets -0.5
            conf_bonus = 0.5 if alt.confidence_level == "High" else (0.0 if alt.confidence_level == "Moderate" else -0.5)
            composite_eval = score_weight + conf_bonus

            if composite_eval > best_composite + 0.3:
                best_composite = composite_eval
                best_duration = alt.duration_seconds
                best_idx = alt.route_index
            elif abs(composite_eval - best_composite) <= 0.3:
                if alt.duration_seconds < best_duration:
                    best_composite = composite_eval
                    best_duration = alt.duration_seconds
                    best_idx = alt.route_index

        alternatives[best_idx].is_recommended = True

        return EnhancedRouteResponse(
            status="success",
            origin=request.origin,
            destination=request.destination,
            recommended_route_index=best_idx,
            routes=alternatives,
        )


route_service = RouteService()
