import uuid
import hashlib
from datetime import datetime, timedelta, timezone
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import Point
from geoalchemy2.shape import from_shape

from app.main import app
from app.models.user import User
from app.models.trip import Trip, TripLocation, TripShare
from app.models.hazard import Hazard
from app.models.notification import Notification
from app.core.deps import get_current_user, get_db


@pytest.fixture
def client():
    return TestClient(app)


def test_trip_full_lifecycle(client, db):
    """Test starting a trip, pausing, resuming, ending, and checking history."""
    test_user = User(
        id=uuid.uuid4(),
        name="Trip Driver",
        email="trip_driver@test.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    trip_id = None
    try:
        # 1. Start trip
        start_res = client.post(
            "/trips",
            json={
                "route": {
                    "type": "LineString",
                    "coordinates": [
                        [77.6000, 12.9000],
                        [77.6100, 12.9000],
                        [77.6200, 12.9000],
                    ],
                },
                "destination": {
                    "lat": 12.9000,
                    "lng": 77.6200,
                    "name": "Koramangala Destination",
                },
                "origin_lat": 12.9000,
                "origin_lng": 77.6000,
            },
        )
        assert start_res.status_code == 201
        data = start_res.json()
        trip_id = data["id"]
        assert data["status"] == "active"
        assert data["destination_name"] == "Koramangala Destination"
        assert data["route"]["type"] == "LineString"

        # 2. Get trip details
        detail_res = client.get(f"/trips/{trip_id}")
        assert detail_res.status_code == 200
        assert detail_res.json()["id"] == trip_id

        # 3. Trip history
        history_res = client.get("/trips?status=active")
        assert history_res.status_code == 200
        assert any(t["id"] == trip_id for t in history_res.json())

        # 4. Pause trip
        pause_res = client.post(f"/trips/{trip_id}/pause")
        assert pause_res.status_code == 200
        assert pause_res.json()["status"] == "paused"

        # 5. Resume trip
        resume_res = client.post(f"/trips/{trip_id}/resume")
        assert resume_res.status_code == 200
        assert resume_res.json()["status"] == "active"

        # 6. End trip
        end_res = client.post(f"/trips/{trip_id}/end")
        assert end_res.status_code == 200
        assert end_res.json()["status"] == "completed"
        assert end_res.json()["ended_at"] is not None

    finally:
        app.dependency_overrides.pop(get_current_user, None)
        if trip_id:
            db.query(TripLocation).filter(TripLocation.trip_id == trip_id).delete()
            db.query(Trip).filter(Trip.id == trip_id).delete()
        db.delete(test_user)
        db.commit()


def test_location_updates_deviation_and_hazard_ahead(client, db):
    """
    Test:
    1. Route deviation (>200m).
    2. 5km ahead hazard warning only when location is fresh.
    3. Missed updates (>180s) creates a notice, NOT an emergency.
    """
    test_user = User(
        id=uuid.uuid4(),
        name="Navigation Tester",
        email="nav_tester@test.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    # Route along 12.9000 from 77.6000 to 77.6500 (~5.5km)
    trip_res = client.post(
        "/trips",
        json={
            "route": {
                "type": "LineString",
                "coordinates": [
                    [77.6000, 12.9000],
                    [77.6250, 12.9000],
                    [77.6500, 12.9000],
                ],
            },
            "destination": {"lat": 12.9000, "lng": 77.6500, "name": "East End"},
            "origin_lat": 12.9000,
            "origin_lng": 77.6000,
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["id"]

    # Insert a hazard ~2.2km ahead at (77.6200, 12.9002)
    haz_id = "test-trip-ahead-haz-01"
    pt = Point(77.6200, 12.9002)
    haz = Hazard(
        id=haz_id,
        type="fallen_tree",
        geometry=from_shape(pt, srid=4326),
        severity=4,
        confidence=0.9,
        source="test",
        description="Fallen tree ahead on route",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    db.merge(haz)
    db.commit()

    try:
        now = datetime.now(timezone.utc)

        # 1. Fresh location update on route -> receives 5km hazard warning
        fresh_res = client.post(
            f"/trips/{trip_id}/locations",
            json={
                "lat": 12.9000,
                "lng": 77.6050,
                "recorded_at": now.isoformat(),
            },
        )
        assert fresh_res.status_code == 200
        fresh_data = fresh_res.json()
        assert fresh_data["is_deviated"] is False
        assert len(fresh_data["hazards_ahead"]) >= 1
        assert any(h["id"] == haz_id for h in fresh_data["hazards_ahead"])

        # 2. Stale location update (10 minutes old) -> NO 5km hazard warning
        stale_time = now - timedelta(minutes=10)
        stale_res = client.post(
            f"/trips/{trip_id}/locations",
            json={
                "lat": 12.9000,
                "lng": 77.6060,
                "recorded_at": stale_time.isoformat(),
            },
        )
        assert stale_res.status_code == 200
        stale_data = stale_res.json()
        assert len(stale_data["hazards_ahead"]) == 0

        # 3. Route deviation (> 200m away, e.g. at lat 12.9050 which is ~550m North)
        deviated_res = client.post(
            f"/trips/{trip_id}/locations",
            json={
                "lat": 12.9050,
                "lng": 77.6100,
                "recorded_at": now.isoformat(),
            },
        )
        assert deviated_res.status_code == 200
        dev_data = deviated_res.json()
        assert dev_data["is_deviated"] is True
        assert dev_data["deviation_meters"] > 200.0

        # 4. Missed updates (> 180s gap)
        # Advance last_seen_at back by 250s
        t_record = db.query(Trip).filter(Trip.id == trip_id).first()
        t_record.last_seen_at = now - timedelta(seconds=250)
        db.commit()

        missed_res = client.post(
            f"/trips/{trip_id}/locations",
            json={
                "lat": 12.9000,
                "lng": 77.6150,
                "recorded_at": now.isoformat(),
            },
        )
        assert missed_res.status_code == 200
        missed_data = missed_res.json()
        assert missed_data["missed_update_notice"] is not None
        assert "no update notice" in missed_data["missed_update_notice"].lower()
        assert "not an emergency" in missed_data["missed_update_notice"].lower()

    finally:
        app.dependency_overrides.pop(get_current_user, None)
        db.query(Notification).filter(Notification.user_id == test_user.id).delete()
        db.query(TripLocation).filter(TripLocation.trip_id == trip_id).delete()
        db.query(Trip).filter(Trip.id == trip_id).delete()
        db.query(Hazard).filter(Hazard.id == haz_id).delete()
        db.delete(test_user)
        db.commit()


def test_trip_sharing_lifecycle(client, db):
    """
    Test:
    1. POST /trips/{id}/share generates private token.
    2. GET /shared/{token} requires NO auth and returns ONLY location, progress, status, last-updated time.
    3. DELETE /trips/{id}/share revokes it.
    """
    test_user = User(
        id=uuid.uuid4(),
        name="Sharing Tester",
        email="sharing_tester@test.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    trip_res = client.post(
        "/trips",
        json={
            "route": {
                "type": "LineString",
                "coordinates": [[77.60, 12.90], [77.62, 12.90]],
            },
            "destination": {"lat": 12.90, "lng": 77.62, "name": "Share Destination"},
            "origin_lat": 12.90,
            "origin_lng": 77.60,
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["id"]

    try:
        # 1. Create share link
        share_res = client.post(f"/trips/{trip_id}/share?expires_in_hours=12")
        assert share_res.status_code == 200
        share_data = share_res.json()
        token = share_data["share_token"]
        assert token
        assert share_data["share_url"] == f"/shared/{token}"

        # Verify token is stored as a SHA-256 hash in database (never plain text)
        expected_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        share_row = db.query(TripShare).filter(TripShare.trip_id == trip_id).first()
        assert share_row is not None
        assert share_row.token_hash == expected_hash
        assert share_row.token_hash != token
        assert share_row.is_revoked is False

        # 2. Public access (NO auth header required)
        # Clear auth override to simulate anonymous user
        app.dependency_overrides.pop(get_current_user, None)

        anon_res = client.get(f"/shared/{token}")
        assert anon_res.status_code == 200
        anon_data = anon_res.json()

        # Must return ONLY location, progress, status and last-updated time
        assert "location" in anon_data
        assert anon_data["location"]["lat"] == 12.90
        assert anon_data["location"]["lng"] == 77.60
        assert "progress" in anon_data
        assert "status" in anon_data
        assert anon_data["status"] == "active"
        assert "last_updated" in anon_data

        # Must NOT expose private user details
        assert "user_id" not in anon_data
        assert "email" not in anon_data
        assert "route" not in anon_data

        # 3. Revoke share link
        app.dependency_overrides[get_current_user] = lambda: test_user
        del_res = client.delete(f"/trips/{trip_id}/share")
        assert del_res.status_code == 204

        # Verify revoked flag in database
        db.refresh(share_row)
        assert share_row.is_revoked is True

        # 4. Access after revoke -> 404
        app.dependency_overrides.pop(get_current_user, None)
        revoked_res = client.get(f"/shared/{token}")
        assert revoked_res.status_code == 404

    finally:
        app.dependency_overrides.pop(get_current_user, None)
        db.query(TripShare).filter(TripShare.trip_id == trip_id).delete()
        db.query(TripLocation).filter(TripLocation.trip_id == trip_id).delete()
        db.query(Trip).filter(Trip.id == trip_id).delete()
        db.delete(test_user)
        db.commit()
