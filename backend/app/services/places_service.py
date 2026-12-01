import math
import time
import json
import logging
import threading
from typing import Optional, List, Dict, Any, Tuple
import requests
import redis

from app.core.config import settings
from app.core.security import redact_secrets
from app.schemas.places import NearbyPlace, NearbyPlacesResponse

logger = logging.getLogger(__name__)


class PlacesServiceUnavailableError(Exception):
    """Raised when external map providers (OSM Overpass & Nominatim) are down or unreachable."""
    pass


class PlacesService:
    """
    Service for discovering nearby safe havens (hospitals, police stations, pharmacies)
    using OpenStreetMap Overpass with multi-mirror failover, Nominatim POI fallback,
    and multi-level caching (Redis + memory + stale emergency fallback).
    """

    OVERPASS_URL = "https://overpass-api.de/api/interpreter"
    CACHE_TTL_SECONDS = 3600  # 1 hour fresh TTL
    STALE_CACHE_TTL_SECONDS = 86400  # 24 hours stale retention for emergency fallback

    def __init__(self):
        # In-memory cache: {key: {"expires_at": float, "stale_until": float, "data": Dict[str, Any]}}
        self._memory_cache: Dict[str, Dict[str, Any]] = {}
        # Concurrency protection: per-key mutex to deduplicate concurrent requests
        self._key_locks: Dict[str, threading.Lock] = {}
        self._master_lock = threading.Lock()

    def _get_key_lock(self, key: str) -> threading.Lock:
        with self._master_lock:
            if key not in self._key_locks:
                self._key_locks[key] = threading.Lock()
            return self._key_locks[key]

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

    def _get_cache(self, key: str, allow_stale: bool = False) -> Optional[Tuple[Dict[str, Any], bool]]:
        """
        Retrieves cached data.
        Returns: (data_dict, is_stale) or None.
        """
        now = time.time()

        # 1. Try Redis
        r = self._get_redis_client()
        if r:
            try:
                cached_val = r.get(key)
                if cached_val:
                    payload = json.loads(cached_val.decode("utf-8"))
                    expires_at = payload.get("expires_at", 0)
                    data = payload.get("data", payload)
                    if now < expires_at:
                        return data, False
                    elif allow_stale:
                        return data, True
            except Exception as e:
                logger.debug(f"Redis get error: {e}")

        # 2. In-memory cache
        if key in self._memory_cache:
            entry = self._memory_cache[key]
            expires_at = entry.get("expires_at", 0)
            stale_until = entry.get("stale_until", 0)
            data = entry.get("data", {})
            if now < expires_at:
                return data, False
            elif allow_stale and now < stale_until:
                return data, True
            elif now >= stale_until:
                del self._memory_cache[key]

        return None

    def _set_cache(self, key: str, data: Dict[str, Any]) -> None:
        now = time.time()
        expires_at = now + self.CACHE_TTL_SECONDS
        stale_until = now + self.STALE_CACHE_TTL_SECONDS

        cache_record = {
            "expires_at": expires_at,
            "stale_until": stale_until,
            "data": data,
        }

        # 1. Try Redis
        r = self._get_redis_client()
        if r:
            try:
                # Store in Redis with stale TTL so it can serve as emergency backup
                r.setex(key, self.STALE_CACHE_TTL_SECONDS, json.dumps(cache_record))
                return
            except Exception as e:
                logger.debug(f"Redis set error: {e}")

        # 2. In-memory fallback
        self._memory_cache[key] = cache_record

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

    def _parse_overpass_elements(
        self, elements: List[Dict[str, Any]], lat: float, lng: float, place_type: str
    ) -> List[NearbyPlace]:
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

            addr_parts = [
                tags.get("addr:housenumber"),
                tags.get("addr:street"),
                tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
                tags.get("addr:city"),
            ]
            clean_addr = ", ".join([p for p in addr_parts if p]) or tags.get("address")
            phone = tags.get("phone") or tags.get("contact:phone") or tags.get("emergency:phone")
            opening_hours = tags.get("opening_hours")

            # RULE: Never claim a place is open unless the source explicitly says so (e.g. '24/7')!
            is_open: Optional[bool] = None
            if opening_hours:
                normalized_hours = opening_hours.strip().lower()
                if "24/7" in normalized_hours:
                    is_open = True
                else:
                    is_open = None
            else:
                is_open = None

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
        places.sort(key=lambda x: x.distance_meters)
        return places

    def _fetch_from_nominatim(
        self, lat: float, lng: float, place_type: str, radius: int
    ) -> List[NearbyPlace]:
        """Fallback querying OpenStreetMap Nominatim POI search."""
        delta_deg = radius / 111320.0
        cos_lat = max(math.cos(math.radians(lat)), 0.01)
        min_lon = lng - (delta_deg / cos_lat)
        max_lon = lng + (delta_deg / cos_lat)
        min_lat = lat - delta_deg
        max_lat = lat + delta_deg

        base_url = getattr(settings, "NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org").rstrip("/")
        url = f"{base_url}/search"
        params = {
            "amenity": place_type,
            "viewbox": f"{min_lon:.5f},{max_lat:.5f},{max_lon:.5f},{min_lat:.5f}",
            "bounded": 1,
            "format": "jsonv2",
            "addressdetails": 1,
            "extratags": 1,
        }
        headers = {
            "User-Agent": "RakshaPath/2.0 (https://rakshapath.org; contact@rakshapath.org)",
            "Accept": "application/json",
        }

        resp = requests.get(url, params=params, headers=headers, timeout=(3.0, 6.0))
        resp.raise_for_status()
        raw_items = resp.json()

        places: List[NearbyPlace] = []
        for item in raw_items:
            try:
                p_lat = float(item["lat"])
                p_lng = float(item["lon"])
            except (ValueError, KeyError, TypeError):
                continue

            dist = self._calculate_haversine_distance(lat, lng, p_lat, p_lng)
            if dist > radius * 1.25:
                continue

            extratags = item.get("extratags") or {}
            addr_dict = item.get("address") or {}
            addr_parts = [
                addr_dict.get("house_number"),
                addr_dict.get("road"),
                addr_dict.get("suburb") or addr_dict.get("neighbourhood"),
                addr_dict.get("city") or addr_dict.get("town") or addr_dict.get("village"),
            ]
            clean_addr = ", ".join([p for p in addr_parts if p]) or item.get("display_name")

            name = item.get("name") or extratags.get("name") or f"Unnamed {place_type.capitalize()}"
            phone = extratags.get("phone") or extratags.get("contact:phone") or extratags.get("emergency:phone")
            opening_hours = extratags.get("opening_hours")

            is_open: Optional[bool] = None
            if opening_hours:
                normalized_hours = opening_hours.strip().lower()
                if "24/7" in normalized_hours:
                    is_open = True
                else:
                    is_open = None
            else:
                is_open = None

            osm_type = item.get("osm_type", "node")
            osm_id_num = item.get("osm_id", "0")
            osm_id = f"osm-{osm_type}-{osm_id_num}"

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

        places.sort(key=lambda x: x.distance_meters)
        return places

    def fetch_nearby(
        self,
        lat: float,
        lng: float,
        place_type: str,
        radius: int = 3000,
    ) -> NearbyPlacesResponse:
        """
        Queries OpenStreetMap Overpass with multi-mirror failover and Nominatim fallback.
        Strictly obeys rules:
        - Never claims open=True unless explicitly confirmed by source (e.g. '24/7').
        - Raises clear HTTP 503 error if external providers are down and no stale cache exists.
        - Never fabricates fake places.
        """
        valid_types = {"hospital", "police", "pharmacy"}
        if place_type not in valid_types:
            raise ValueError(f"Invalid place type '{place_type}'. Must be one of: {sorted(list(valid_types))}")

        cache_key = f"nearby:{place_type}:{round(lat, 3)}:{round(lng, 3)}:{radius}"

        # 1. Check fresh cache
        cached = self._get_cache(cache_key, allow_stale=False)
        if cached:
            cached_data, _ = cached
            return NearbyPlacesResponse(
                places=[NearbyPlace(**p) for p in cached_data.get("places", [])],
                count=len(cached_data.get("places", [])),
                source=cached_data.get("source", "openstreetmap_overpass"),
                cached=True,
                is_stale=False,
            )

        # 2. Concurrency protection (single-flight deduplication)
        lock = self._get_key_lock(cache_key)
        with lock:
            # Re-check cache inside lock
            cached = self._get_cache(cache_key, allow_stale=False)
            if cached:
                cached_data, _ = cached
                return NearbyPlacesResponse(
                    places=[NearbyPlace(**p) for p in cached_data.get("places", [])],
                    count=len(cached_data.get("places", [])),
                    source=cached_data.get("source", "openstreetmap_overpass"),
                    cached=True,
                    is_stale=False,
                )

            # Build Overpass QL query
            query = f"""
            [out:json][timeout:10];
            (
              node["amenity"="{place_type}"](around:{radius},{lat},{lng});
              way["amenity"="{place_type}"](around:{radius},{lat},{lng});
            );
            out center tags;
            """
            headers = {
                "User-Agent": "RakshaPath/2.0 (https://rakshapath.org; contact@rakshapath.org)",
                "Accept": "application/json",
            }

            raw_endpoints = getattr(settings, "OVERPASS_ENDPOINTS", [self.OVERPASS_URL])
            if isinstance(raw_endpoints, str):
                endpoints = [raw_endpoints]
            elif isinstance(raw_endpoints, list):
                endpoints = list(raw_endpoints)
            else:
                endpoints = [self.OVERPASS_URL]

            places: Optional[List[NearbyPlace]] = None
            successful_source = "openstreetmap_overpass"

            # Tier 1: Try Overpass mirrors with bounded connection & read timeouts (max 4.5s total budget)
            overpass_start = time.time()
            for endpoint in endpoints:
                if time.time() - overpass_start > 4.5:
                    logger.warning("Overpass mirror time budget exceeded (4.5s). Failing over immediately to Nominatim.")
                    break
                try:
                    resp = requests.post(
                        endpoint,
                        data={"data": query},
                        headers=headers,
                        timeout=(1.5, 2.5),
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        elements = data.get("elements", [])
                        places = self._parse_overpass_elements(elements, lat, lng, place_type)
                        successful_source = f"openstreetmap_overpass ({endpoint})"
                        logger.info(f"Successfully retrieved {len(places)} places from Overpass mirror: {endpoint}")
                        break
                    else:
                        logger.warning(f"Overpass mirror {endpoint} returned HTTP {resp.status_code}")
                except Exception as e:
                    err_msg = redact_secrets(str(e))
                    logger.warning(f"Overpass mirror {endpoint} error: {err_msg}")

            # Tier 2: If all Overpass mirrors failed, failover to OpenStreetMap Nominatim POI search
            if places is None:
                logger.warning("All Overpass mirrors failed or timed out. Failing over to OpenStreetMap Nominatim POI search.")
                try:
                    places = self._fetch_from_nominatim(lat, lng, place_type, radius)
                    successful_source = "openstreetmap_nominatim"
                    logger.info(f"Successfully retrieved {len(places)} places from OpenStreetMap Nominatim fallback.")
                except Exception as e:
                    err_msg = redact_secrets(str(e))
                    logger.error(f"Nominatim fallback also failed: {err_msg}")

            # Tier 3: If live fetch succeeded, cache and return fresh result
            if places is not None:
                cache_payload = {
                    "places": [p.model_dump() for p in places],
                    "source": successful_source,
                }
                self._set_cache(cache_key, cache_payload)
                return NearbyPlacesResponse(
                    places=places,
                    count=len(places),
                    source=successful_source,
                    cached=False,
                    is_stale=False,
                )

            # Tier 4: Disaster Recovery - Stale cache fallback
            stale_cached = self._get_cache(cache_key, allow_stale=True)
            if stale_cached:
                cached_data, _ = stale_cached
                logger.warning(f"All external map providers unavailable. Serving stale cached data for {cache_key}")
                return NearbyPlacesResponse(
                    places=[NearbyPlace(**p) for p in cached_data.get("places", [])],
                    count=len(cached_data.get("places", [])),
                    source=f"{cached_data.get('source', 'openstreetmap')} (stale cache)",
                    cached=True,
                    is_stale=True,
                )

            # Tier 5: All providers failed and no cache exists -> Raise 503 error
            # NEVER fabricate places!
            raise PlacesServiceUnavailableError(
                "OpenStreetMap Overpass and fallback map providers are temporarily unavailable or unreachable."
            )


places_service = PlacesService()
