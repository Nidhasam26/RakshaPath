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
