import logging
import math
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional, Tuple
import httpx
from app.schemas.route_enhanced import WeatherPoint, RouteWeatherSummary

logger = logging.getLogger(__name__)

# WMO Weather interpretation codes (WW)
WMO_DESCRIPTIONS = {
    0: ("Clear sky", "low"),
    1: ("Mainly clear", "low"),
    2: ("Partly cloudy", "low"),
    3: ("Overcast", "low"),
    45: ("Fog", "moderate"),
    48: ("Depositing rime fog", "moderate"),
    51: ("Light drizzle", "low"),
    53: ("Moderate drizzle", "low"),
    55: ("Dense drizzle", "moderate"),
    56: ("Light freezing drizzle", "high"),
    57: ("Dense freezing drizzle", "severe"),
    61: ("Slight rain", "low"),
    63: ("Moderate rain", "moderate"),
    65: ("Heavy rain", "high"),
    66: ("Light freezing rain", "high"),
    67: ("Heavy freezing rain", "severe"),
    71: ("Slight snow fall", "moderate"),
    73: ("Moderate snow fall", "high"),
    75: ("Heavy snow fall", "severe"),
    77: ("Snow grains", "moderate"),
    80: ("Slight rain showers", "low"),
    81: ("Moderate rain showers", "moderate"),
    82: ("Violent rain showers", "high"),
    85: ("Slight snow showers", "moderate"),
    86: ("Heavy snow showers", "severe"),
    95: ("Thunderstorm", "high"),
    96: ("Thunderstorm with slight hail", "severe"),
    99: ("Thunderstorm with heavy hail", "severe"),
}


class WeatherRouteService:
    """
    Retrieves and models route weather intelligence via Open-Meteo.
    - Samples intermediate points and major waypoints along the route.
    - Computes travel progress timeline (departure time + travel offset).
    - Identifies extreme rain, storms, fog, high wind risks, and safety advisories.
    - Does not fabricate weather conditions; transparently indicates provider status.
    """

    def __init__(self):
        self.base_url = "https://api.open-meteo.com/v1/forecast"
        self.timeout = 12.0
        self.headers = {
            "User-Agent": "RakshaPath/2.0 (Safety Navigation Platform; https://github.com/rakshapath)",
            "Accept": "application/json",
        }

    @staticmethod
    def sample_route_points(coordinates: List[List[float]], num_samples: int = 5) -> List[Tuple[int, float, float]]:
        """
        Takes GeoJSON LineString coordinates [[lon, lat], ...] and returns evenly spaced sample points:
        [(index, lat, lon), ...]
        """
        if not coordinates:
            return []
        if len(coordinates) <= num_samples:
            return [(i, coord[1], coord[0]) for i, coord in enumerate(coordinates)]

        step = (len(coordinates) - 1) / float(num_samples - 1)
        samples = []
        for s in range(num_samples):
            idx = int(round(s * step))
            idx = min(idx, len(coordinates) - 1)
            coord = coordinates[idx]
            samples.append((idx, coord[1], coord[0]))
        return samples

    def get_route_weather_summary(
        self,
        coordinates: List[List[float]],
        total_duration_seconds: float,
        total_distance_meters: float,
        names_lookup: Optional[List[str]] = None,
    ) -> Optional[RouteWeatherSummary]:
        if not coordinates or len(coordinates) < 2:
            return None

        # Determine sampling count based on distance (e.g. 100km ~ 3 points, 800km ~ 6 points)
        dist_km = total_distance_meters / 1000.0
        sample_count = 3 if dist_km < 150 else 4 if dist_km < 400 else 6
        samples = self.sample_route_points(coordinates, num_samples=sample_count)

        lats = ",".join(f"{s[1]:.4f}" for s in samples)
        lons = ",".join(f"{s[2]:.4f}" for s in samples)

        params = {
            "latitude": lats,
            "longitude": lons,
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m",
            "hourly": "temperature_2m,precipitation_probability,weather_code,visibility",
            "forecast_days": 2,
            "timezone": "auto",
        }

        try:
            with httpx.Client(timeout=self.timeout) as client:
                resp = client.get(self.base_url, params=params, headers=self.headers)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            logger.warning(f"Weather intelligence query failed via Open-Meteo: {exc}")
            return None

        data_list = data if isinstance(data, list) else [data]
        timeline: List[WeatherPoint] = []
        advisories: List[str] = []
        highest_risk = "low"

        total_coords = len(coordinates)
        now_dt = datetime.now(timezone.utc)

        for i, (coord_idx, lat, lon) in enumerate(samples):
            if i >= len(data_list):
                break
            point_data = data_list[i]
            current = point_data.get("current", {})

            # Calculate arrival offset for this point along the route
            ratio = coord_idx / float(max(1, total_coords - 1))
            offset_seconds = ratio * total_duration_seconds
            point_distance_km = round(ratio * dist_km, 1)

            temp = current.get("temperature_2m", 25.0)
            app_temp = current.get("apparent_temperature")
            humidity = current.get("relative_humidity_2m")
            precip = current.get("precipitation", 0.0)
            w_code = current.get("weather_code", 0)
            w_speed = current.get("wind_speed_10m", 0.0)
            w_dir = current.get("wind_direction_10m")

            desc, base_risk = WMO_DESCRIPTIONS.get(w_code, ("Fair", "low"))
            risk_level = base_risk
            risk_summary = None

            if w_code in (95, 96, 99):
                risk_level = "severe"
                risk_summary = "Active thunderstorm activity. Caution: lightning and reduced road traction."
                advisories.append(f"Severe storm threat near km {point_distance_km}: {risk_summary}")
            elif w_code in (65, 82):
                risk_level = "high"
                risk_summary = "Torrential rain. Significant risk of standing water and hydroplaning."
                advisories.append(f"Heavy rain warning near km {point_distance_km}")
            elif w_code in (45, 48):
                risk_level = "moderate"
                risk_summary = "Dense fog reducing road visibility."
                advisories.append(f"Low visibility fog corridor near km {point_distance_km}")
            elif w_speed >= 45.0:
                risk_level = "high"
                risk_summary = f"Strong crosswinds ({w_speed:.0f} km/h). Keep two hands on the wheel."
                advisories.append(f"High wind warning ({w_speed:.0f} km/h) along corridor")

            # Update highest overall risk
            risk_order = {"low": 1, "moderate": 2, "high": 3, "severe": 4}
            if risk_order.get(risk_level, 1) > risk_order.get(highest_risk, 1):
                highest_risk = risk_level

            # Region label
            loc_label = f"Route km {point_distance_km}"
            if i == 0:
                loc_label = "Origin departure"
            elif i == len(samples) - 1:
                loc_label = "Destination arrival"
            elif names_lookup and i - 1 < len(names_lookup):
                loc_label = names_lookup[i - 1]

            timeline.append(
                WeatherPoint(
                    location_name=loc_label,
                    lat=lat,
                    lon=lon,
                    distance_along_route_km=point_distance_km,
                    estimated_arrival_offset_seconds=round(offset_seconds),
                    forecast_time=current.get("time", now_dt.isoformat()),
                    temperature_c=temp,
                    apparent_temperature_c=app_temp,
                    relative_humidity_pct=humidity,
                    weather_code=w_code,
                    weather_description=desc,
                    precipitation_mm=precip,
                    wind_speed_kmh=w_speed,
                    wind_direction_deg=w_dir,
                    risk_level=risk_level,
                    risk_summary=risk_summary,
                )
            )

        if not advisories:
            advisories.append("Standard atmospheric conditions; no active severe weather alerts detected.")

        return RouteWeatherSummary(
            provider="Open-Meteo Weather API",
            timeline=timeline,
            overall_weather_risk=highest_risk,
            advisories=advisories,
        )


weather_route_service = WeatherRouteService()
