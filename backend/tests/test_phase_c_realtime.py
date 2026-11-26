import uuid
from datetime import datetime, timedelta, timezone
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app
from app.core.security import create_access_token
from app.models.user import User, Contact
from app.models.trip import Trip, TripLocation, TripShare
from app.models.sos import SOSAlert
from app.models.police import PoliceIncident
from app.models.notification import Notification
from app.core.deps import get_current_user, get_db
from geoalchemy2.shape import from_shape
from shapely.geometry import LineString, Point


@pytest.fixture
def test_users(db):
    user_traveller = User(
        id=uuid.uuid4(),
        name="PhaseC Traveller",
        email=f"traveller_{uuid.uuid4().hex[:6]}@test.com",
        phone=f"+9198{uuid.uuid4().int % 100000000:08d}",
        role="user",
    )
    user_operator = User(
        id=uuid.uuid4(),
        name="PhaseC Operator",
        email=f"operator_{uuid.uuid4().hex[:6]}@test.com",
        phone=f"+9197{uuid.uuid4().int % 100000000:08d}",
        role="operator",
    )
    user_other = User(
        id=uuid.uuid4(),
        name="PhaseC Other User",
        email=f"other_{uuid.uuid4().hex[:6]}@test.com",
        phone=f"+9196{uuid.uuid4().int % 100000000:08d}",
        role="user",
    )
    db.add_all([user_traveller, user_operator, user_other])
    db.commit()
    return user_traveller, user_operator, user_other


# ============================================================================
# 1. Real-Time Communication & WebSocket Auth Tests
# ============================================================================

def test_websocket_missing_token(client):
    """WebSocket connection without token must be rejected with 1008 policy violation."""
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/ws/user"):
            pass
    assert exc.value.code == 1008

    with pytest.raises(WebSocketDisconnect) as exc_pol:
        with client.websocket_connect("/ws/police"):
            pass
    assert exc_pol.value.code == 1008


def test_websocket_invalid_token(client):
    """WebSocket connection with invalid JWT must be rejected with 1008."""
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/ws/user?token=invalid.jwt.token"):
            pass
    assert exc.value.code == 1008


def test_websocket_expired_token(client, test_users):
    """WebSocket connection with expired JWT must be rejected with 1008."""
    traveller, _, _ = test_users
    expired_token = create_access_token(
        data={"sub": str(traveller.id)},
        expires_delta=timedelta(seconds=-10),  # expired 10s ago
    )
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"/ws/user?token={expired_token}"):
            pass
    assert exc.value.code == 1008


def test_police_websocket_unauthorized_role(client, test_users):
    """Regular user (role='user') connecting to /ws/police must be rejected with 1008."""
    traveller, _, _ = test_users
    token = create_access_token(data={"sub": str(traveller.id)})
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"/ws/police?token={token}"):
            pass
    assert exc.value.code == 1008


def test_police_websocket_authorized_success_and_ping(client, test_users):
    """Authorized operator connecting to /ws/police can connect and perform heartbeat ping/pong."""
    _, operator, _ = test_users
    token = create_access_token(data={"sub": str(operator.id)})
    with client.websocket_connect(f"/ws/police?token={token}") as websocket:
        websocket.send_text("ping")
        data = websocket.receive_text()
        assert "pong" in data


def test_user_websocket_authorized_success_and_ping(client, test_users):
    """Authenticated user connecting to /ws/user can connect and perform heartbeat ping/pong."""
    traveller, _, _ = test_users
    token = create_access_token(data={"sub": str(traveller.id)})
    with client.websocket_connect(f"/ws/user?token={token}") as websocket:
        websocket.send_text("ping")
        data = websocket.receive_text()
        assert "pong" in data


# ============================================================================
# 2. Family Sharing Public WebSocket Tests
# ============================================================================

def test_shared_trip_websocket_valid_token(client, db, test_users):
    """Public guest tracking shared trip via valid token receives initial state snapshot."""
    import secrets
    import hashlib
    traveller, _, _ = test_users
    now = datetime.now(timezone.utc)

    line = LineString([(77.5946, 12.9716), (77.5950, 12.9720)])
    trip = Trip(
        id=uuid.uuid4(),
        user_id=traveller.id,
        route=from_shape(line, srid=4326),
        status="active",
        started_at=now,
        last_seen_at=now,
        last_lat=12.9716,
        last_lng=77.5946,
        destination_lat=12.9720,
        destination_lng=77.5950,
        destination_name="Destination Point",
    )
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    share = TripShare(
        id=uuid.uuid4(),
        trip_id=trip.id,
        token_hash=token_hash,
        expires_at=now + timedelta(hours=24),
        is_revoked=False,
    )
    db.add_all([trip, share])
    db.commit()

    with client.websocket_connect(f"/ws/shared/{raw_token}") as websocket:
        msg = websocket.receive_json()
        assert msg["event"] == "initial_state"
        assert msg["data"]["status"] == "active"
        assert "location" in msg["data"]
        # Test heartbeat
        websocket.send_text("ping")
        pong = websocket.receive_text()
        assert "pong" in pong


def test_shared_trip_websocket_expired_and_revoked(client, db, test_users):
    """Connecting with expired or revoked share token must be rejected with 1008."""
    import secrets
    import hashlib
    traveller, _, _ = test_users
    now = datetime.now(timezone.utc)

    line = LineString([(77.5946, 12.9716), (77.5950, 12.9720)])
    trip = Trip(
        id=uuid.uuid4(),
        user_id=traveller.id,
        route=from_shape(line, srid=4326),
        status="active",
        started_at=now,
        last_lat=12.9716,
        last_lng=77.5946,
    )

    # 1. Expired token
    expired_raw = secrets.token_urlsafe(32)
    share_expired = TripShare(
        id=uuid.uuid4(),
        trip_id=trip.id,
        token_hash=hashlib.sha256(expired_raw.encode()).hexdigest(),
        expires_at=now - timedelta(minutes=5),
        is_revoked=False,
    )

    # 2. Revoked token
    revoked_raw = secrets.token_urlsafe(32)
    share_revoked = TripShare(
        id=uuid.uuid4(),
        trip_id=trip.id,
        token_hash=hashlib.sha256(revoked_raw.encode()).hexdigest(),
        expires_at=now + timedelta(hours=24),
        is_revoked=True,
    )

    db.add_all([trip, share_expired, share_revoked])
    db.commit()

    with pytest.raises(WebSocketDisconnect) as exc_exp:
        with client.websocket_connect(f"/ws/shared/{expired_raw}"):
            pass
    assert exc_exp.value.code == 1008

    with pytest.raises(WebSocketDisconnect) as exc_rev:
        with client.websocket_connect(f"/ws/shared/{revoked_raw}"):
            pass
    assert exc_rev.value.code == 1008


# ============================================================================
# 3. SOS Idempotency & Lifecycle Tests
# ============================================================================

def test_sos_idempotency_duplicate_prevention(client, db, test_users):
    """Submitting SOS with the same idempotency_key must return the existing alert without creating a duplicate."""
    traveller, _, _ = test_users
    app.dependency_overrides[get_current_user] = lambda: traveller
    app.dependency_overrides[get_db] = lambda: db

    idempotency_key = f"client-key-{uuid.uuid4().hex[:8]}"

    try:
        # First creation
        res1 = client.post(
            "/sos",
            json={
                "lat": 12.9716,
                "lng": 77.5946,
                "note": "First SOS trigger",
                "idempotency_key": idempotency_key,
            },
        )
        assert res1.status_code == 201
        data1 = res1.json()
        sos_id_1 = data1["id"]
        assert data1["idempotency_key"] == idempotency_key

        # Second creation with identical idempotency_key
        res2 = client.post(
            "/sos",
            json={
                "lat": 12.9716,
                "lng": 77.5946,
                "note": "Duplicate SOS trigger attempt",
                "idempotency_key": idempotency_key,
            },
        )
        assert res2.status_code == 201
        data2 = res2.json()
        assert data2["id"] == sos_id_1

        # Check via header X-Idempotency-Key
        res3 = client.post(
            "/sos",
            headers={"X-Idempotency-Key": idempotency_key},
            json={
                "lat": 12.9716,
                "lng": 77.5946,
                "note": "Third attempt with header",
            },
        )
        assert res3.status_code == 201
        assert res3.json()["id"] == sos_id_1

        # Verify only 1 SOS record exists in DB with this key
        count = db.query(SOSAlert).filter(SOSAlert.idempotency_key == idempotency_key).count()
        assert count == 1
    finally:
        app.dependency_overrides.clear()


# ============================================================================
# 4. Police Incident Management Workflow
# ============================================================================

def test_police_incident_workflow_transitions(client, db, test_users):
    """Tests full police incident lifecycle: new -> acknowledged -> in_progress (assigned) -> resolved."""
    traveller, operator, _ = test_users
    now = datetime.now(timezone.utc)

    # 1. Create incident
    incident = PoliceIncident(
        id=uuid.uuid4(),
        user_id=traveller.id,
        incident_number=f"POL-{uuid.uuid4().hex[:8].upper()}",
        lat=12.9716,
        lng=77.5946,
        severity="high",
        status="new",
        description="Phase C Test Incident",
        simulated=True,
        created_at=now,
        updated_at=now,
    )
    db.add(incident)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: operator
    app.dependency_overrides[get_db] = lambda: db

    try:
        token = create_access_token(data={"sub": str(operator.id)})
        headers = {"Authorization": f"Bearer {token}"}

        # 2. Acknowledge incident
        ack_res = client.post(
            f"/police/incidents/{incident.id}/acknowledge",
            headers=headers,
            json={"acknowledged_by": "Officer Rao (Badge #401)"},
        )
        assert ack_res.status_code == 200
        ack_data = ack_res.json()
        assert ack_data["status"] == "acknowledged"
        assert ack_data["acknowledged_by"] == "Officer Rao (Badge #401)"
        assert ack_data["acknowledged_at"] is not None

        # 3. Assign incident to officer (advances status to in_progress)
        assign_res = client.post(
            f"/police/incidents/{incident.id}/assign",
            headers=headers,
            json={"assigned_officer": "PCR-Unit-Bengaluru-Central"},
        )
        assert assign_res.status_code == 200
        assign_data = assign_res.json()
        assert assign_data["status"] == "in_progress"
        assert assign_data["assigned_officer"] == "PCR-Unit-Bengaluru-Central"
        assert assign_data["assigned_at"] is not None

        # 4. Resolve incident
        resolve_res = client.patch(
            f"/police/incidents/{incident.id}/status",
            headers=headers,
            json={"status": "resolved"},
        )
        assert resolve_res.status_code == 200
        resolve_data = resolve_res.json()
        assert resolve_data["status"] == "resolved"
        assert resolve_data["resolved_at"] is not None
    finally:
        app.dependency_overrides.clear()


# ============================================================================
# 5. Live Trip Tracking & Out-of-Order Telemetry
# ============================================================================

def test_live_trip_out_of_order_telemetry(client, db, test_users):
    """Out-of-order GPS telemetry must be recorded in trip_locations history but not rewind trip.last_seen_at."""
    from app.services.trip_service import trip_service
    traveller, _, _ = test_users
    now = datetime.now(timezone.utc)

    line = LineString([(77.5946, 12.9716), (77.5960, 12.9730)])
    trip = Trip(
        id=uuid.uuid4(),
        user_id=traveller.id,
        route=from_shape(line, srid=4326),
        status="active",
        started_at=now - timedelta(minutes=10),
        last_seen_at=now,
        last_lat=12.9725,
        last_lng=77.5955,
        destination_lat=12.9730,
        destination_lng=77.5960,
    )
    db.add(trip)
    db.commit()

    # Out-of-order update with timestamp from 5 minutes ago
    older_time = now - timedelta(minutes=5)
    resp = trip_service.record_location_update(
        db=db,
        trip_id=trip.id,
        user_id=traveller.id,
        lat=12.9720,
        lng=77.5950,
        speed_mps=12.5,
        recorded_at=older_time,
    )

    db.refresh(trip)
    # Trip last_lat and last_lng must NOT be rewound to the older location
    assert trip.last_lat == 12.9725
    assert trip.last_lng == 77.5955

    # But the historical location was saved in trip_locations
    history_point = db.query(TripLocation).filter(
        TripLocation.trip_id == trip.id,
        TripLocation.lat == 12.9720,
    ).first()
    assert history_point is not None


# ============================================================================
# 6. Granular Contact Relationships
# ============================================================================

def test_contact_granular_relationship(client, db, test_users):
    """Emergency contacts support granular relationships (e.g. Sister, Doctor, Friend) while maintaining backward compatibility."""
    traveller, _, _ = test_users
    app.dependency_overrides[get_current_user] = lambda: traveller
    app.dependency_overrides[get_db] = lambda: db

    try:
        # Create contact with granular relationship
        create_res = client.post(
            "/contacts",
            json={
                "name": "Dr. Ananya Sharma",
                "phone": "+919876543210",
                "type": "family",
                "relationship": "Doctor",
            },
        )
        assert create_res.status_code == 201
        data = create_res.json()
        assert data["name"] == "Dr. Ananya Sharma"
        assert data["type"] == "family"
        assert data["relationship"] == "Doctor"
        contact_id = data["id"]

        # Update contact relationship
        put_res = client.put(
            f"/contacts/{contact_id}",
            json={
                "relationship": "Primary Physician",
            },
        )
        assert put_res.status_code == 200
        assert put_res.json()["relationship"] == "Primary Physician"
    finally:
        app.dependency_overrides.clear()


# ============================================================================
# 7. Notification Creation and Object-Level Authorization
# ============================================================================

def test_notification_creation_and_scoping(client, db, test_users):
    """Notifications must be scoped to the authenticated recipient and not accessible to other users."""
    traveller, _, other_user = test_users
    from app.services.notification_service import notification_service

    notif, _ = notification_service.create_notification(
        db=db,
        user_id=traveller.id,
        title="Emergency Proximity Notice",
        message="Test alert for Traveller",
        notif_type="hazard_ahead",
    )

    # 1. Other user cannot mark it read (IDOR protection)
    app.dependency_overrides[get_current_user] = lambda: other_user
    app.dependency_overrides[get_db] = lambda: db
    try:
        res = client.patch(f"/notifications/{notif.id}/read")
        assert res.status_code == 404
    finally:
        app.dependency_overrides.clear()

    # 2. Owner can mark it read
    app.dependency_overrides[get_current_user] = lambda: traveller
    app.dependency_overrides[get_db] = lambda: db
    try:
        res_owner = client.patch(f"/notifications/{notif.id}/read")
        assert res_owner.status_code == 200
        assert res_owner.json()["is_read"] is True
    finally:
        app.dependency_overrides.clear()
