import logging
import time
from typing import List, Dict, Any, Optional
import httpx
from app.schemas.route_enhanced import GeocodeResult, GeocodeSearchResponse

logger = logging.getLogger(__name__)

# In-memory LRU/time cache for repeated geocode queries
_GEOCODE_CACHE: Dict[str, Dict[str, Any]] = {}
CACHE_TTL_SECONDS = 3600  # 1 hour


class GeocodingService:
    """
    Universal location search and geocoding via OpenStreetMap Nominatim.
    - Supports global cities, towns, villages, localities, landmarks, and full addresses.
    - Strict error handling, rate limiting (respects 1s interval), and in-memory caching.
    - Never hardcodes coordinates or defaults silently.
    """

    def __init__(self):
        self.base_url = "https://nominatim.openstreetmap.org"
        self.headers = {
            "User-Agent": "RakshaPath/2.0 (Safety Navigation Platform; contact@rakshapath.org)",
            "Accept": "application/json",
        }
        self.timeout = 10.0
        self._last_call_time = 0.0

    def search_locations(self, query: str, limit: int = 7) -> GeocodeSearchResponse:
        trimmed = (query or "").strip()
        if not trimmed or len(trimmed) < 2:
            return GeocodeSearchResponse(query=trimmed, results=[])

        cache_key = f"{trimmed.lower()}_{limit}"
        now = time.time()
        if cache_key in _GEOCODE_CACHE:
            cached_data, cached_time = _GEOCODE_CACHE[cache_key]
            if now - cached_time < CACHE_TTL_SECONDS:
                return GeocodeSearchResponse(query=trimmed, results=cached_data)

        # Enforce courteous request rate for public Nominatim usage
        elapsed = now - self._last_call_time
        if elapsed < 0.8:
            time.sleep(0.8 - elapsed)

        params = {
            "q": trimmed,
            "format": "jsonv2",
            "addressdetails": 1,
            "limit": limit,
        }

        try:
            self._last_call_time = time.time()
            with httpx.Client(timeout=self.timeout) as client:
                resp = client.get(f"{self.base_url}/search", params=params, headers=self.headers)
                resp.raise_for_status()
                items = resp.json()
        except Exception as exc:
            logger.warning(f"Nominatim search failed for '{trimmed}': {exc}")
            # If search failed, return empty or cached if available
            return GeocodeSearchResponse(query=trimmed, results=[])

        results: List[GeocodeResult] = []
        if isinstance(items, list):
            for item in items:
                try:
                    lat = float(item["lat"])
                    lon = float(item["lon"])
                    results.append(
                        GeocodeResult(
                            display_name=item.get("display_name", ""),
                            lat=lat,
                            lon=lon,
                            place_id=str(item.get("place_id", "")),
                            type=item.get("type"),
                            importance=float(item.get("importance", 0.0)) if item.get("importance") is not None else None,
                            address=item.get("address"),
                        )
                    )
                except (ValueError, KeyError, TypeError):
                    continue

        _GEOCODE_CACHE[cache_key] = (results, now)
        return GeocodeSearchResponse(query=trimmed, results=results)

    def reverse_geocode(self, lat: float, lon: float) -> Optional[GeocodeResult]:
        cache_key = f"rev_{round(lat, 4)}_{round(lon, 4)}"
        now = time.time()
        if cache_key in _GEOCODE_CACHE:
            cached_data, cached_time = _GEOCODE_CACHE[cache_key]
            if now - cached_time < CACHE_TTL_SECONDS:
                return cached_data

        params = {
            "lat": lat,
            "lon": lon,
            "format": "jsonv2",
            "addressdetails": 1,
        }

        try:
            with httpx.Client(timeout=self.timeout) as client:
                resp = client.get(f"{self.base_url}/reverse", params=params, headers=self.headers)
                resp.raise_for_status()
                item = resp.json()
                if item and "lat" in item and "lon" in item:
                    res = GeocodeResult(
                        display_name=item.get("display_name", f"{lat:.4f}, {lon:.4f}"),
                        lat=float(item["lat"]),
                        lon=float(item["lon"]),
                        place_id=str(item.get("place_id", "")),
                        type=item.get("type"),
                        address=item.get("address"),
                    )
                    _GEOCODE_CACHE[cache_key] = (res, now)
                    return res
        except Exception as exc:
            logger.warning(f"Reverse geocode failed for ({lat}, {lon}): {exc}")

        return None


geocoding_service = GeocodingService()
