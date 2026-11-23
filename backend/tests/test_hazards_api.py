from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
from shapely.geometry import Point
from geoalchemy2.shape import from_shape

from app.main import app
from app.models.hazard import Hazard
from app.core.deps import get_db


def test_hazards_list_and_filters(client, db):
    # Insert test hazard
    test_id = "test-haz-filter-001"
    pt = Point(77.5946, 12.9716)
    haz = Hazard(
        id=test_id,
        type="water_logging",
        geometry=from_shape(pt, srid=4326),
        severity=3,
        confidence=0.9,
        source="test",
        description="Filter test hazard",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    db.merge(haz)
    db.commit()

    try:
        # 1. Filter by exact type
        res_type = client.get("/hazards?type=water_logging")
        assert res_type.status_code == 200
        items = res_type.json()
        assert all(h["type"] == "water_logging" for h in items)
        assert any(h["id"] == test_id for h in items)

        # 2. Filter by exact severity
        res_sev = client.get("/hazards?severity=3")
        assert res_sev.status_code == 200
        items = res_sev.json()
        assert all(h["severity"] == 3 for h in items)
        assert any(h["id"] == test_id for h in items)

        # 3. Filter by min_severity
        res_min_sev = client.get("/hazards?min_severity=2")
        assert res_min_sev.status_code == 200
        items = res_min_sev.json()
        assert all(h["severity"] >= 2 for h in items)

        # 4. Filter by bbox encompassing the point
        bbox = "77.58,12.96,77.60,12.98"
        res_bbox = client.get(f"/hazards?bbox={bbox}")
        assert res_bbox.status_code == 200
        items = res_bbox.json()
        assert any(h["id"] == test_id for h in items)

    finally:
        db.query(Hazard).filter(Hazard.id == test_id).delete()
        db.commit()


def test_hazard_detail_endpoint(client, db):
    test_id = "test-haz-detail-001"
    pt = Point(77.6000, 12.9500)
    haz = Hazard(
        id=test_id,
        type="accident",
        geometry=from_shape(pt, srid=4326),
        severity=4,
        confidence=0.95,
        source="test",
        description="Detailed accident report",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=3),
    )
    db.merge(haz)
    db.commit()

    try:
        # GET existing hazard by ID
        res = client.get(f"/hazards/{test_id}")
        assert res.status_code == 200
        data = res.json()
        assert data["id"] == test_id
        assert data["type"] == "accident"
        assert data["severity"] == 4
        assert data["confidence"] == 0.95
        assert data["description"] == "Detailed accident report"
        assert data["geometry"]["type"] == "Point"

        # GET non-existent hazard -> 404
        res_404 = client.get("/hazards/non-existent-hazard-id-xyz")
        assert res_404.status_code == 404
        assert "not found" in res_404.json()["detail"].lower()

    finally:
        db.query(Hazard).filter(Hazard.id == test_id).delete()
        db.commit()
