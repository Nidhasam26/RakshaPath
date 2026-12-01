from datetime import datetime, timedelta, timezone
from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import Point
from geoalchemy2.shape import from_shape

from app.main import app
from app.models.hazard import Hazard
from app.core.config import settings
from app.core.deps import get_db
from app.schemas.route import RouteHazardDetail
from app.services.route_service import route_service, RouteConfigurationError


@pytest.fixture
def client():
    return TestClient(app)


def test_route_missing_ors_key_returns_not_configured(client):
    """When OPENROUTESERVICE_API_KEY is missing and routing provider is unavailable, POST /route must return a clear 'not configured' error."""
    with patch.object(settings, "OPENROUTESERVICE_API_KEY", ""), patch.object(route_service, "fetch_routes_from_osrm", side_effect=RouteConfigurationError("OpenRouteService is not configured.")):
        res = client.post(
            "/route",
            json={
                "origin": {"lat": 12.9716, "lon": 77.5946},
                "destination": {"lat": 12.9352, "lon": 77.6245},
            },
        )
        assert res.status_code == 503
        err_msg = res.json()["detail"].lower()
        assert "not configured" in err_msg


def test_route_planning_with_mocked_ors(client, db):
    """
    Test POST /route with mocked OpenRouteService directions:
    - Route 0: passes through (77.6000, 12.9000) to (77.6200, 12.9000). A hazard is at (77.6100, 12.9005) (~55m away).
    - Route 1: detours through (77.6000, 12.8800) to (77.6200, 12.8800). No hazard within 200m.
    Verifies distance, duration, geometry, PostGIS ST_DWithin hazards, 0-10 safety score, reasons, and recommended route.
    """
    app.dependency_overrides[get_db] = lambda: db

    # 1. Insert test hazard along Route 0
    haz_id = "test-route-hazard-001"
    pt = Point(77.6100, 12.9005)
    test_hazard = Hazard(
        id=haz_id,
        type="flood",
        geometry=from_shape(pt, srid=4326),
        severity=3,
        confidence=0.9,
        source="test",
        description="Road flooded near underpass",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    db.merge(test_hazard)
    db.commit()

    # 2. Mock ORS response with 2 routes
    mock_routes = [
        {
            "geometry": {
                "type": "LineString",
                "coordinates": [
                    [77.6000, 12.9000],
                    [77.6100, 12.9000],
                    [77.6200, 12.9000],
                ],
            },
            "distance": 2200.0,
            "duration": 300.0,
        },
        {
            "geometry": {
                "type": "LineString",
                "coordinates": [
                    [77.6000, 12.8800],
                    [77.6100, 12.8800],
                    [77.6200, 12.8800],
                ],
            },
            "distance": 2500.0,
            "duration": 350.0,
        },
    ]

    try:
        with patch.object(settings, "OPENROUTESERVICE_API_KEY", "mock-ors-key-12345"):
            with patch.object(route_service, "fetch_routes_from_ors", return_value=mock_routes):
                res = client.post(
                    "/route",
                    json={
                        "origin": {"lat": 12.9000, "lon": 77.6000},
                        "destination": {"lat": 12.9000, "lon": 77.6200},
                        "alternatives": 2,
                    },
                )
                assert res.status_code == 200
                data = res.json()

                assert data["status"] == "success"
                assert len(data["routes"]) == 2

                # Route 0 has the flood hazard detected
                r0 = data["routes"][0]
                assert r0["route_index"] == 0
                assert r0["distance_meters"] == 2200.0
                assert r0["duration_seconds"] == 300.0
                assert r0["geometry"]["type"] == "LineString"
                assert r0["is_safety_score_estimate"] is True
                assert len(r0["hazards"]) >= 1
                assert any(h["id"] == haz_id for h in r0["hazards"])
                # Hazard reduces safety score below 10.0
                assert 0.0 <= r0["safety_score"] < 10.0
                assert len(r0["score_reasons"]) > 0
                assert any("flood" in reason.lower() for reason in r0["score_reasons"])

                # Route 1 is clear of hazards
                r1 = data["routes"][1]
                assert r1["route_index"] == 1
                assert r1["distance_meters"] == 2500.0
                assert r1["hazards_count"] == 0
                assert 0.0 < r1["safety_score"] <= 9.5
                assert r1["safety_score"] > r0["safety_score"]
                assert r1["is_safety_score_estimate"] is True
                assert r1["confidence_level"] in ("High", "Moderate", "Low — Unmonitored")

                # Recommended route must be Route 1 (safer)
                assert r1["is_recommended"] is True
                assert r0["is_recommended"] is False
                assert data["recommended_route_index"] == 1

    finally:
        app.dependency_overrides.clear()
        db.query(Hazard).filter(Hazard.id == haz_id).delete()
        db.commit()


def test_missing_data_never_raises_score():
    """Missing or unmonitored data must never raise the safety score above the 10.0 ceiling, and unmonitored roads are capped."""
    score, reasons = route_service.calculate_safety_score(hazards=[], distance_meters=5000.0)
    assert score <= 10.0
    assert any("estimate" in r.lower() or "caution" in r.lower() or "base" in r.lower() or "monitoring" in r.lower() for r in reasons)


def test_route_unmonitored_corridor_capped_and_confidence_low():
    """Routes in unmonitored corridors with zero reported hazards must receive Low confidence and score <= 6.5."""
    score, reasons = route_service.calculate_safety_score(
        hazards=[],
        distance_meters=800000.0,
        monitoring_coverage_pct=15.0,
        confidence_level="Low — Unmonitored",
        weather_summary=None,
    )
    # Must NOT be 10.0!
    assert score <= 6.5
    assert any("unmonitored" in r.lower() or "not evidence of safe" in r.lower() for r in reasons)


def test_route_stale_hazard_reduced_penalty():
    """Stale hazard reports (>6h) must have reduced penalty compared to fresh hazards."""
    now_utc = datetime.now(timezone.utc)
    fresh_hazard = RouteHazardDetail(
        id="h-fresh",
        type="accident",
        severity=3,
        confidence=1.0,
        source="police",
        created_at=now_utc - timedelta(minutes=15),
        is_stale=False,
    )
    stale_hazard = RouteHazardDetail(
        id="h-stale",
        type="accident",
        severity=3,
        confidence=1.0,
        source="police",
        created_at=now_utc - timedelta(hours=14),
        is_stale=True,
    )

    score_fresh, _ = route_service.calculate_safety_score(
        hazards=[fresh_hazard],
        confidence_level="High",
        monitoring_coverage_pct=90.0,
    )
    score_stale, _ = route_service.calculate_safety_score(
        hazards=[stale_hazard],
        confidence_level="High",
        monitoring_coverage_pct=90.0,
    )

    assert score_stale > score_fresh  # Stale report has less severe penalty than active ongoing accident


def test_route_closure_critical_penalty():
    """Confirmed road closures must reduce safety score below 3.0 with Severe Danger assessment."""
    closure_hazard = RouteHazardDetail(
        id="h-closure",
        type="road_closure",
        severity=4,
        confidence=1.0,
        source="official",
        created_at=datetime.now(timezone.utc),
        is_stale=False,
    )

    res = route_service.calculate_safety_score(
        hazards=[closure_hazard],
        confidence_level="High",
        monitoring_coverage_pct=90.0,
    )

    assert res.score <= 2.5
    assert "severe danger" in res.safety_assessment.lower() or "blocked" in res.safety_assessment.lower()
    assert any("closure" in r.lower() or "blocked" in r.lower() for r in res.reasons)
