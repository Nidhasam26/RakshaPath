import uuid
from unittest.mock import patch, MagicMock
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.security import create_access_token
from app.models.user import User, Contact
from app.models.trip import Trip
from app.models.sos import SOSAlert, SOSRetryQueue
from app.models.police import PoliceIncident
from app.models.notification import Notification
from app.services.sos_service import sos_service
from shapely.geometry import LineString
from geoalchemy2.shape import from_shape


@pytest.fixture
def test_user(db):
    suffix = uuid.uuid4().hex[:6]
    user = User(
        id=uuid.uuid4(),
        email=f"sos_user_{suffix}@example.com",
        phone=f"+9198{suffix}123",
        password_hash="mock_hash",
        name="SOS Test User",
        role="user",
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    contact = Contact(
        id=uuid.uuid4(),
        user_id=user.id,
        name="Emergency Contact 1",
        phone="+919876543210",
        type="family",
    )
    db.add(contact)
    db.commit()

    yield user

    db.query(Notification).filter(Notification.user_id == user.id).delete()
    db.query(PoliceIncident).filter(PoliceIncident.user_id == user.id).delete()
    db.query(SOSRetryQueue).filter(SOSRetryQueue.contact_id == contact.id).delete()
    db.query(SOSAlert).filter(SOSAlert.user_id == user.id).delete()
    db.query(Trip).filter(Trip.user_id == user.id).delete()
    db.query(Contact).filter(Contact.user_id == user.id).delete()
    db.query(User).filter(User.id == user.id).delete()
    db.commit()


@pytest.fixture
def auth_headers(test_user):
    token = create_access_token({"sub": str(test_user.id)})
    return {"Authorization": f"Bearer {token}"}


def test_sos_unauthenticated():
    client = TestClient(app)
    res = client.post("/sos", json={"lat": 12.97, "lng": 77.59})
    assert res.status_code == 401


def test_sos_creation_unconfigured_twilio(test_user, auth_headers, db):
    """
    When Twilio is not configured:
    - Status stays 'queued' or 'failed' with honest reason. Never fake success!
    - Linked to active trip and records last known coordinates.
    - Creates a police incident with simulated=True.
    - Adds items to sos_retry_queue.
    """
    client = TestClient(app)

    # Create active trip for user
    route_geom = from_shape(LineString([[77.59, 12.97], [77.60, 12.98]]), srid=4326)
    trip = Trip(
        id=uuid.uuid4(),
        user_id=test_user.id,
        route=route_geom,
        status="active",
        last_lat=12.9750,
        last_lng=77.5950,
    )
    db.add(trip)
    db.commit()

    with patch.object(sos_service, "is_twilio_configured", return_value=False):
        # Coordinates omitted in request -> fallback to active trip location
        res = client.post("/sos", json={"note": "Car breakdown, need assistance"}, headers=auth_headers)
        assert res.status_code == 201
        data = res.json()

        assert data["user_id"] == str(test_user.id)
        assert data["trip_id"] == str(trip.id)
        assert data["lat"] == 12.9750
        assert data["lng"] == 77.5950
        assert data["status"] == "queued"
        assert "Twilio is not configured" in data["failure_reason"]
        assert data["police_incident_id"] is not None
        assert data["police_incident_number"].startswith("POL-SOS-")

        # Verify retry queue
        queued = db.query(SOSRetryQueue).filter(SOSRetryQueue.sos_id == uuid.UUID(data["id"])).all()
        assert len(queued) >= 1
        assert queued[0].status == "queued"
        assert queued[0].phone == "+919876543210"

        # Verify police incident
        incident = db.query(PoliceIncident).filter(PoliceIncident.sos_id == uuid.UUID(data["id"])).first()
        assert incident is not None
        assert incident.simulated is True
        assert incident.status == "new"
        assert incident.severity == "critical"


def test_sos_creation_with_configured_twilio(test_user, auth_headers, db):
    """
    When Twilio is configured and returns message SID:
    - Status is 'sent' and twilio_message_sid is stored.
    - contacts_notified_count is incremented.
    """
    client = TestClient(app)
    mock_sid = f"SM{uuid.uuid4().hex}"

    with patch.object(sos_service, "is_twilio_configured", return_value=True):
        with patch.object(sos_service, "_send_twilio_sms", return_value=mock_sid):
            res = client.post("/sos", json={"lat": 12.9100, "lng": 77.6300, "note": "Night emergency"}, headers=auth_headers)
            assert res.status_code == 201
            data = res.json()

            assert data["status"] == "sent"
            assert data["twilio_message_sid"] == mock_sid
            assert data["contacts_notified_count"] == 1


def test_twilio_callback_progression(test_user, auth_headers, db):
    """
    Tests honest status progression via POST /sos/twilio-callback:
    - 'delivered' -> 'delivery_confirmed'
    - 'failed' -> 'failed'
    """
    client = TestClient(app)
    mock_sid = f"SM{uuid.uuid4().hex}"

    # Create initial SOS with sent status
    with patch.object(sos_service, "is_twilio_configured", return_value=True):
        with patch.object(sos_service, "_send_twilio_sms", return_value=mock_sid):
            res = client.post("/sos", json={"lat": 12.92, "lng": 77.62}, headers=auth_headers)
            sos_id = res.json()["id"]

    # Delivery confirmation webhook
    callback_res = client.post(
        "/sos/twilio-callback",
        data={"MessageSid": mock_sid, "MessageStatus": "delivered"},
    )
    assert callback_res.status_code == 200

    # Verify updated status
    detail_res = client.get(f"/sos/{sos_id}", headers=auth_headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["status"] == "delivery_confirmed"

    # Now simulate failure callback
    client.post(
        "/sos/twilio-callback",
        data={"MessageSid": mock_sid, "MessageStatus": "failed"},
    )
    detail_res2 = client.get(f"/sos/{sos_id}", headers=auth_headers)
    assert detail_res2.json()["status"] == "failed"


def test_sos_cancellation_flow(test_user, auth_headers, db):
    """
    User cancels active SOS:
    - Status marked as 'cancelled'.
    - Linked police incident resolved.
    """
    client = TestClient(app)

    with patch.object(sos_service, "is_twilio_configured", return_value=False):
        create_res = client.post("/sos", json={"lat": 12.93, "lng": 77.61}, headers=auth_headers)
        sos_id = create_res.json()["id"]

        cancel_res = client.post(
            f"/sos/{sos_id}/cancel",
            json={"reason": "False alarm triggered accidentally"},
            headers=auth_headers,
        )
        assert cancel_res.status_code == 200
        data = cancel_res.json()
        assert data["status"] == "cancelled"
        assert data["cancelled_at"] is not None

        # Verify police incident is resolved
        incident = db.query(PoliceIncident).filter(PoliceIncident.sos_id == uuid.UUID(sos_id)).first()
        assert incident.status == "resolved"
        assert "Cancelled by user" in incident.description


def test_sos_history_and_detail(test_user, auth_headers):
    client = TestClient(app)
    with patch.object(sos_service, "is_twilio_configured", return_value=False):
        client.post("/sos", json={"lat": 12.90, "lng": 77.60}, headers=auth_headers)
        client.post("/sos", json={"lat": 12.95, "lng": 77.65}, headers=auth_headers)

    history_res = client.get("/sos", headers=auth_headers)
    assert history_res.status_code == 200
    alerts = history_res.json()
    assert len(alerts) >= 2


def test_sos_missing_coordinates_never_invents_city_gps_and_persists_notification(test_user, auth_headers, db):
    """
    When GPS coordinates are omitted and no active trip exists:
    - Does NOT invent city coordinates in incident description or SMS text.
    - Returns location_available=False and location_source='unavailable'.
    - Persists an in-app Notification row for the user.
    """
    client = TestClient(app)
    with patch.object(sos_service, "is_twilio_configured", return_value=False):
        res = client.post(
            "/sos",
            json={"lat": None, "lng": None, "note": "Permission denied on browser"},
            headers=auth_headers,
        )
        assert res.status_code == 201
        data = res.json()
        assert data["location_available"] is False
        assert data["location_source"] == "unavailable"
        assert data["queued_contacts_count"] >= 1

        incident = db.query(PoliceIncident).filter(PoliceIncident.sos_id == uuid.UUID(data["id"])).first()
        assert incident is not None
        assert "Unavailable" in incident.description
        assert test_user.email not in incident.description

        retry_row = db.query(SOSRetryQueue).filter(SOSRetryQueue.sos_id == uuid.UUID(data["id"])).first()
        assert retry_row is not None
        assert "Unavailable" in retry_row.message
        assert "maps.google.com/?q=12.9716" not in retry_row.message

        notif = db.query(Notification).filter(Notification.user_id == test_user.id, Notification.type == "sos").first()
        assert notif is not None
        assert data["police_incident_number"] in notif.message


def test_sos_retry_and_ownership_isolation(test_user, auth_headers, db):
    """
    Verifies POST /sos/{id}/retry increments retry_count safely and prevents another user
    from viewing, retrying, or cancelling test_user's SOS alert.
    """
    client = TestClient(app)
    other = User(
        id=uuid.uuid4(),
        email=f"other_sos_{uuid.uuid4().hex[:6]}@example.com",
        phone=f"+9191{uuid.uuid4().int % 100000000:08d}",
        password_hash="mock_hash",
        name="Other Traveller",
        role="user",
    )
    police_role_user = User(
        id=uuid.uuid4(),
        email=f"police_role_{uuid.uuid4().hex[:6]}@example.com",
        phone=f"+9192{uuid.uuid4().int % 100000000:08d}",
        password_hash="mock_hash",
        name="Officer Kiran",
        role="police",
    )
    db.add_all([other, police_role_user])
    db.commit()

    other_headers = {"Authorization": f"Bearer {create_access_token({'sub': str(other.id)})}"}
    police_headers = {"Authorization": f"Bearer {create_access_token({'sub': str(police_role_user.id)})}"}

    try:
        with patch.object(sos_service, "is_twilio_configured", return_value=False):
            create_res = client.post(
                "/sos",
                json={"lat": 12.9716, "lng": 77.5946, "accuracy_m": 18.4, "note": "Need help"},
                headers=auth_headers,
            )
            assert create_res.status_code == 201
            sos_id = create_res.json()["id"]

            # Other user cannot view, retry, or cancel test_user's SOS
            assert client.get(f"/sos/{sos_id}", headers=other_headers).status_code == 404
            assert client.post(f"/sos/{sos_id}/retry", headers=other_headers).status_code == 404
            assert client.post(f"/sos/{sos_id}/cancel", headers=other_headers).status_code == 404

            # Owner can retry queued SMS
            retry_res = client.post(f"/sos/{sos_id}/retry", headers=auth_headers)
            assert retry_res.status_code == 200
            assert retry_res.json()["status"] == "queued"

            q_item = db.query(SOSRetryQueue).filter(SOSRetryQueue.sos_id == uuid.UUID(sos_id)).first()
            assert q_item.retry_count == 1

            # Police role user can view incidents on /police/incidents
            pol_res = client.get("/police/incidents", headers=police_headers)
            assert pol_res.status_code == 200
            assert any(inc["sos_id"] == sos_id for inc in pol_res.json())
    finally:
        db.query(User).filter(User.id.in_([other.id, police_role_user.id])).delete()
        db.commit()
