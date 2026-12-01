from unittest.mock import patch
import pytest
import requests
from fastapi.testclient import TestClient

from app.main import app
from app.services.places_service import places_service


@pytest.fixture(autouse=True)
def clear_places_cache():
    places_service._memory_cache.clear()
    yield
    places_service._memory_cache.clear()


@pytest.fixture
def mock_overpass_response():
    return {
        "version": 0.6,
        "generator": "Overpass API",
        "elements": [
            {
                "type": "node",
                "id": 1001,
                "lat": 12.9720,
                "lon": 77.5950,
                "tags": {
                    "amenity": "hospital",
                    "name": "Apollo City Hospital",
                    "opening_hours": "24/7",
                    "addr:street": "MG Road",
                    "addr:city": "Bengaluru",
                    "phone": "+918012345678",
                },
            },
            {
                "type": "way",
                "id": 2002,
                "center": {"lat": 12.9780, "lon": 77.6000},
                "tags": {
                    "amenity": "hospital",
                    "name": "KIMS Medical Care",
                    "opening_hours": "Mo-Fr 08:00-20:00",
                    "addr:street": "Residency Road",
                },
            },
            {
                "type": "node",
                "id": 3003,
                "lat": 12.9850,
                "lon": 77.6100,
                "tags": {
                    "amenity": "hospital",
                    "name": "Community Clinic",
                },
            },
        ],
    }


def test_nearby_places_validation():
    client = TestClient(app)

    # Missing parameters -> 422
    res_missing = client.get("/places/nearby")
    assert res_missing.status_code == 422

    # Invalid place type -> 422
    res_bad_type = client.get("/places/nearby?lat=12.97&lng=77.59&type=cinema")
    assert res_bad_type.status_code == 422


def test_nearby_places_success_and_honest_open_status(mock_overpass_response):
    client = TestClient(app)

    mock_resp = requests.Response()
    mock_resp.status_code = 200
    mock_resp._content = b""
    with patch.object(mock_resp, "json", return_value=mock_overpass_response):
        with patch("requests.post", return_value=mock_resp):
            res = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=hospital&radius=3000")
            assert res.status_code == 200
            data = res.json()

            assert data["count"] == 3
            assert data["cached"] is False
            places = data["places"]

            # Place 1: Explicit 24/7 in source -> is_open is True
            p1 = next(p for p in places if p["id"] == "osm-node-1001")
            assert p1["name"] == "Apollo City Hospital"
            assert p1["is_open"] is True
            assert p1["phone"] == "+918012345678"
            assert "MG Road" in p1["address"]

            # Place 2: Custom hours 'Mo-Fr 08:00-20:00' -> is_open is None (never claim open unless source confirms!)
            p2 = next(p for p in places if p["id"] == "osm-way-2002")
            assert p2["name"] == "KIMS Medical Care"
            assert p2["is_open"] is None

            # Place 3: No opening_hours in source -> is_open is None
            p3 = next(p for p in places if p["id"] == "osm-node-3003")
            assert p3["name"] == "Community Clinic"
            assert p3["is_open"] is None

            # Verify proximity sort (closest first)
            distances = [p["distance_meters"] for p in places]
            assert distances == sorted(distances)


def test_nearby_places_caching(mock_overpass_response):
    client = TestClient(app)

    mock_resp = requests.Response()
    mock_resp.status_code = 200
    with patch.object(mock_resp, "json", return_value=mock_overpass_response):
        with patch("requests.post", return_value=mock_resp) as mock_post:
            # 1. First call -> fetches from Overpass
            res1 = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=police&radius=2500")
            assert res1.status_code == 200
            assert res1.json()["cached"] is False
            assert mock_post.call_count == 1

            # 2. Second identical call -> served from cache
            res2 = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=police&radius=2500")
            assert res2.status_code == 200
            assert res2.json()["cached"] is True
            assert mock_post.call_count == 1  # No additional external call


def test_nearby_places_service_down_handling():
    client = TestClient(app)

    with patch("requests.post", side_effect=requests.exceptions.ConnectTimeout("Overpass timeout")):
        with patch("requests.get", side_effect=requests.exceptions.ConnectTimeout("Nominatim timeout")):
            res = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=pharmacy")
            assert res.status_code == 503
            data = res.json()
            assert "temporarily unavailable" in data["detail"]


def test_nearby_places_overpass_mirror_failover(mock_overpass_response):
    """Verifies that if the first Overpass mirror returns 502, it fails over to the next mirror."""
    client = TestClient(app)

    resp_502 = requests.Response()
    resp_502.status_code = 502
    resp_502._content = b"Gateway Timeout / Capacity"

    resp_200 = requests.Response()
    resp_200.status_code = 200
    resp_200._content = b""

    with patch.object(resp_200, "json", return_value=mock_overpass_response):
        with patch("requests.post", side_effect=[resp_502, resp_200]) as mock_post:
            res = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=hospital&radius=3000")
            assert res.status_code == 200
            data = res.json()
            assert data["count"] == 3
            assert data["cached"] is False
            assert mock_post.call_count == 2


def test_nearby_places_nominatim_fallback():
    """Verifies that if all Overpass mirrors fail, it safely fails over to OpenStreetMap Nominatim POI search."""
    client = TestClient(app)

    mock_nominatim_response = [
        {
            "place_id": 12345,
            "osm_type": "way",
            "osm_id": 134024870,
            "lat": "13.3339920",
            "lon": "74.7421626",
            "name": "Ajjarkaadu Government Hospital",
            "display_name": "Ajjarkaadu Government Hospital, Udupi",
            "address": {
                "amenity": "Ajjarkaadu Government Hospital",
                "road": "Nairkere Road",
                "city": "Udupi",
            },
            "extratags": {
                "opening_hours": "24/7",
                "phone": "+918202520555",
            },
        }
    ]

    resp_nominatim = requests.Response()
    resp_nominatim.status_code = 200
    resp_nominatim._content = b""

    with patch("requests.post", side_effect=requests.exceptions.ConnectTimeout("Overpass timeout")):
        with patch.object(resp_nominatim, "json", return_value=mock_nominatim_response):
            with patch("requests.get", return_value=resp_nominatim):
                res = client.get("/places/nearby?lat=13.3408&lng=74.7421&type=hospital&radius=3000")
                assert res.status_code == 200
                data = res.json()
                assert data["count"] == 1
                assert data["source"] == "openstreetmap_nominatim"
                assert data["cached"] is False
                assert data["is_stale"] is False
                place = data["places"][0]
                assert place["name"] == "Ajjarkaadu Government Hospital"
                assert place["is_open"] is True
                assert place["phone"] == "+918202520555"


def test_nearby_places_stale_cache_fallback():
    """Verifies that if all external map providers fail, stale cached data is returned with is_stale=True."""
    client = TestClient(app)

    # Seed stale cache entry
    cache_key = "nearby:pharmacy:12.972:77.595:3000"
    places_service._memory_cache[cache_key] = {
        "expires_at": 100.0,  # Expired in past
        "stale_until": 9999999999.0,  # Retained for emergency
        "data": {
            "source": "openstreetmap_overpass",
            "places": [
                {
                    "id": "osm-node-9999",
                    "name": "Stale Cached Pharmacy",
                    "type": "pharmacy",
                    "lat": 12.972,
                    "lng": 77.595,
                    "distance_meters": 50.0,
                    "address": "MG Road",
                    "phone": None,
                    "opening_hours": None,
                    "is_open": None,
                }
            ],
        },
    }

    with patch("requests.post", side_effect=requests.exceptions.ConnectTimeout("Overpass timeout")):
        with patch("requests.get", side_effect=requests.exceptions.ConnectTimeout("Nominatim timeout")):
            res = client.get("/places/nearby?lat=12.9716&lng=77.5946&type=pharmacy&radius=3000")
            assert res.status_code == 200
            data = res.json()
            assert data["count"] == 1
            assert data["cached"] is True
            assert data["is_stale"] is True
            assert data["places"][0]["name"] == "Stale Cached Pharmacy"
