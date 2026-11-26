import os
from unittest.mock import patch, MagicMock
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import Settings
from app.core.security import create_access_token
from app.models.user import User
from app.core.deps import get_db, get_current_user
from app.schemas.hazard import IngestSummaryResponse



def test_ingestion_area_bbox_calculation():
    """Verify default Bengaluru center and 20km radius calculates correct bbox."""
    s = Settings(
        INGESTION_CENTER_LAT=12.9716,
        INGESTION_CENTER_LON=77.5946,
        INGESTION_RADIUS_KM=20.0,
    )
    bbox = s.get_ingestion_bbox()
    parts = [float(x) for x in bbox.split(",")]
    assert len(parts) == 4
    min_lon, min_lat, max_lon, max_lat = parts
    # Check that center is roughly within bounds
    assert min_lon < 77.5946 < max_lon
    assert min_lat < 12.9716 < max_lat
    # Check that radius produces ~0.36 deg span
    assert 0.3 < (max_lat - min_lat) < 0.4
    assert 0.3 < (max_lon - min_lon) < 0.4


def test_admin_ingest_unauthenticated(client):
    """POST /admin/ingest requires authentication."""
    response = client.post("/admin/ingest")
    assert response.status_code == 401
    assert "detail" in response.json()


def test_admin_ingest_forbidden_for_normal_user(client):
    """POST /admin/ingest returns 403 Forbidden for role 'user'."""
    normal_user = User(
        id="11111111-1111-1111-1111-111111111111",
        name="Normal User",
        email="user@test.com",
        role="user",
    )
    app.dependency_overrides[get_current_user] = lambda: normal_user
    try:
        response = client.post("/admin/ingest")
        assert response.status_code == 403
        assert "forbidden" in response.json()["detail"].lower()
    finally:
        app.dependency_overrides.clear()


def test_admin_ingest_allowed_for_admin_user(client):
    """POST /admin/ingest succeeds for role 'admin' and returns counts per source."""
    admin_user = User(
        id="22222222-2222-2222-2222-222222222222",
        name="Admin User",
        email="admin@test.com",
        role="admin",
    )
    app.dependency_overrides[get_current_user] = lambda: admin_user

    mock_db = MagicMock()
    app.dependency_overrides[get_db] = lambda: mock_db

    mock_summary = IngestSummaryResponse(
        status="completed",
        sources_processed=["tomtom", "open_meteo"],
        hazards_ingested=3,
        hazards_archived=0,
        counts={
            "tomtom": {"fetched": 2, "saved": 2, "status": "success", "error": None},
            "open_meteo": {"fetched": 1, "saved": 1, "status": "success", "error": None},
        },
        logs=[
            {"source": "tomtom", "status": "success", "fetched": 2, "saved": 2},
            {"source": "open_meteo", "status": "success", "fetched": 1, "saved": 1},
        ],
    )

    with patch("app.api.endpoints.admin.hazard_service.ingest_all", return_value=mock_summary):
        try:
            response = client.post("/admin/ingest")
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "completed"
            assert data["hazards_ingested"] == 3
            assert "tomtom" in data["counts"]
            assert data["counts"]["tomtom"]["saved"] == 2
            assert "open_meteo" in data["counts"]
            assert data["counts"]["open_meteo"]["saved"] == 1
        finally:
            app.dependency_overrides.clear()


def test_one_line_logging_format(capsys):
    """Verify that hazard ingestion logs one plain line per run: source, number fetched, number saved, any error."""
    from app.services.hazard_service import HazardIngestionService
    service = HazardIngestionService()
    mock_db = MagicMock()

    # Mock connector returning 2 hazards
    mock_connector = MagicMock()
    mock_connector.is_configured.return_value = True
    mock_connector.fetch_hazards.return_value = [MagicMock(), MagicMock()]

    service.connectors["mock_source"] = mock_connector

    from app.services.hazard_service import DeduplicationResult
    with patch.object(service, "deduplicate_and_persist", return_value=DeduplicationResult(saved=2, skipped=0)):
        service.ingest_all(mock_db, sources=["mock_source"])

    captured = capsys.readouterr()
    assert "[Ingestion] source=mock_source, fetched=2, saved=2, skipped=0, error=none" in captured.out
