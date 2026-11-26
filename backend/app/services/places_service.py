import math
import time
import json
import logging
from typing import Optional, List, Dict, Any, Tuple
import requests
import redis

from app.core.config import settings
from app.core.security import redact_secrets
from app.schemas.places import NearbyPlace, NearbyPlacesResponse

logger = logging.getLogger(__name__)


class PlacesServiceUnavailableError(Exception):
    """Raised when the external OpenStreetMap Overpass service is down or unreachable."""
    pass


class PlacesService:
    """Service for discovering nearby safe havens (hospitals, police stations, pharmacies) via OSM Overpass."""

    OVERPASS_URL = "https://overpass-api.de/api/interpreter"
    CACHE_TTL_SECONDS = 3600  # 1 hour cache

    def __init__(self):
        # In-memory fallback cache: {key: (expiry_timestamp, data_dict)}
        self._memory_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}

    def _get_redis_client(self) -> Optional[redis.Redis]:
        """Returns active Redis client if configured and reachable; otherwise None."""
        if not settings.REDIS_URL or not settings.REDIS_URL.strip():
            return None
        try:
            client = redis.from_url(settings.REDIS_URL, socket_timeout=1.0)
            if client.ping():
                return client
        except Exception:
            pass
        return None

    def _get_cache(self, key: str) -> Optional[Dict[str, Any]]:
        # 1. Try Redis
        r = self._get_redis_client()
        if r:
            try:
                cached_val = r.get(key)
                if cached_val:
                    return json.loads(cached_val.decode("utf-8"))
            except Exception as e:
                logger.debug(f"Redis get error: {e}")

        # 2. In-memory fallback
        now = time.time()
        if key in self._memory_cache:
            exp, data = self._memory_cache[key]
            if now < exp:
                return data
            else:
                del self._memory_cache[key]

        return None

    def _set_cache(self, key: str, data: Dict[str, Any]) -> None:
        # 1. Try Redis
        r = self._get_redis_client()
        if r:
            try:
                r.setex(key, self.CACHE_TTL_SECONDS, json.dumps(data))
                return
            except Exception as e:
                logger.debug(f"Redis set error: {e}")

        # 2. In-memory fallback
        exp = time.time() + self.CACHE_TTL_SECONDS
        self._memory_cache[key] = (exp, data)

    def _calculate_haversine_distance(self, lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        """Calculates spherical distance in meters between two lat/lon coordinates."""
        r = 6371000.0  # Earth radius in meters
        phi1 = math.radians(lat1)
        phi2 = math.radians(lat2)
        delta_phi = math.radians(lat2 - lat1)
        delta_lambda = math.radians(lon2 - lon1)

        a = math.sin(delta_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
        c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
        return round(r * c, 1)

    def fetch_nearby(
        self,
        lat: float,
        lng: float,
        place_type: str,
        radius: int = 3000,
    ) -> NearbyPlacesResponse:
        """
        Queries OpenStreetMap Overpass API for nearby amenities (hospital, police, pharmacy).
        Results are cached in Redis if available, otherwise in-memory.
        Strictly obeys rules:
        - Never claims open=True unless explicitly confirmed by source (e.g. '24/7').
        - Raises clear error if OpenStreetMap Overpass is down.
        """
        valid_types = {"hospital", "police", "pharmacy"}
        if place_type not in valid_types:
            raise ValueError(f"Invalid place type '{place_type}'. Must be one of: {sorted(list(valid_types))}")

        # Cache key rounded to ~100m to maximize cache hit rate while retaining high proximity
        cache_key = f"nearby:{place_type}:{round(lat, 3)}:{round(lng, 3)}:{radius}"
        cached_data = self._get_cache(cache_key)
        if cached_data:
            return NearbyPlacesResponse(
                places=[NearbyPlace(**p) for p in cached_data.get("places", [])],
                count=len(cached_data.get("places", [])),
                source="openstreetmap_overpass",
                cached=True,
            )

        # Build Overpass QL query
        query = f"""
        [out:json][timeout:15];
        (
          node["amenity"="{place_type}"](around:{radius},{lat},{lng});
          way["amenity"="{place_type}"](around:{radius},{lat},{lng});
        );
        out center tags;
        """

        try:
            resp = requests.post(
                self.OVERPASS_URL,
                data={"data": query},
                headers={"User-Agent": "RakshaPath/1.0 (Emergency Safety Navigator)"},
                timeout=12,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as e:
            err_msg = redact_secrets(str(e))
            logger.error(f"OpenStreetMap Overpass request failed: {err_msg}")
            raise PlacesServiceUnavailableError(
                "OpenStreetMap Overpass API is temporarily unavailable or unreachable."
            ) from None

        elements = data.get("elements", [])
        places: List[NearbyPlace] = []

        for el in elements:
            tags = el.get("tags", {})
            name = tags.get("name") or tags.get("name:en") or f"Unnamed {place_type.capitalize()}"

            # Coordinates: node has lat/lon, way has center.lat/center.lon
            p_lat = el.get("lat") or el.get("center", {}).get("lat")
            p_lng = el.get("lon") or el.get("center", {}).get("lon")

            if p_lat is None or p_lng is None:
                continue

            dist = self._calculate_haversine_distance(lat, lng, p_lat, p_lng)

            # Build address string from OSM address tags if present
            addr_parts = [
                tags.get("addr:housenumber"),
                tags.get("addr:street"),
                tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
                tags.get("addr:city"),
            ]
            clean_addr = ", ".join([p for p in addr_parts if p]) or tags.get("address")

            phone = tags.get("phone") or tags.get("contact:phone") or tags.get("emergency:phone")
            opening_hours = tags.get("opening_hours")

            # RULE: Never claim a place is open unless the source says so!
            # If the source explicitly states '24/7', we know it is open.
            # Otherwise, if opening_hours is missing or has complex conditionals, is_open is None (unverified).
            is_open: Optional[bool] = None
            if opening_hours:
                normalized_hours = opening_hours.strip().lower()
                if "24/7" in normalized_hours:
                    is_open = True
                else:
                    is_open = None  # Source specifies hours, but live open status is not verified
            else:
                is_open = None  # No hours specified by source

            osm_id = f"osm-{el.get('type', 'node')}-{el.get('id')}"

            places.append(
                NearbyPlace(
                    id=osm_id,
                    name=name,
                    type=place_type,
                    lat=p_lat,
                    lng=p_lng,
                    distance_meters=dist,
                    address=clean_addr,
                    phone=phone,
                    opening_hours=opening_hours,
                    is_open=is_open,
                )
            )

        # Sort places by proximity (closest first)
        places.sort(key=lambda x: x.distance_meters)

        # Cache results
        cache_payload = {
            "places": [p.model_dump() for p in places],
        }
        self._set_cache(cache_key, cache_payload)

        return NearbyPlacesResponse(
            places=places,
            count=len(places),
            source="openstreetmap_overpass",
            cached=False,
        )


places_service = PlacesService()
