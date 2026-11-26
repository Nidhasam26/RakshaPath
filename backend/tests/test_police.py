import uuid
from datetime import datetime, timezone
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.security import create_access_token
from app.models.user import User
from app.models.police import PoliceIncident
from app.services.police_ws import police_ws_manager


@pytest.fixture
def operator_user(db):
    suffix = uuid.uuid4().hex[:6]
    user = User(
        id=uuid.uuid4(),
        email=f"operator_{suffix}@rakshapath.gov.in",
        phone=f"+9199{suffix}888",
        password_hash="mock_hash",
        name="Officer Sharma",
        role="operator",
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    yield user

    db.query(PoliceIncident).filter(PoliceIncident.user_id == user.id).delete()
    db.query(User).filter(User.id == user.id).delete()
    db.commit()


@pytest.fixture
def normal_user(db):
    suffix = uuid.uuid4().hex[:6]
    user = User(
        id=uuid.uuid4(),
        email=f"civilian_{suffix}@example.com",
        phone=f"+9188{suffix}999",
        password_hash="mock_hash",
        name="Civilian User",
        role="user",
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    yield user

    db.query(User).filter(User.id == user.id).delete()
    db.commit()


@pytest.fixture
def operator_headers(operator_user):
    token = create_access_token({"sub": str(operator_user.id)})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def normal_headers(normal_user):
    token = create_access_token({"sub": str(normal_user.id)})
    return {"Authorization": f"Bearer {token}"}


def test_police_incidents_permissions(operator_headers, normal_headers):
    client = TestClient(app)

    # 1. Unauthenticated -> 401
    res = client.get("/police/incidents")
    assert res.status_code == 401

    # 2. Normal user -> 403 Forbidden
    res = client.get("/police/incidents", headers=normal_headers)
    assert res.status_code == 403

    # 3. Operator user -> 200 OK
    res = client.get("/police/incidents", headers=operator_headers)
    assert res.status_code == 200


def test_police_incidents_filtering_and_detail(operator_user, operator_headers, db):
    client = TestClient(app)

    inc1 = PoliceIncident(
        id=uuid.uuid4(),
        user_id=operator_user.id,
        incident_number=f"POL-TEST-{uuid.uuid4().hex[:6]}",
        lat=12.93,
        lng=77.62,
        severity="critical",
        status="new",
        description="Assault alert reported",
        simulated=True,
    )
    inc2 = PoliceIncident(
        id=uuid.uuid4(),
        user_id=operator_user.id,
        incident_number=f"POL-TEST-{uuid.uuid4().hex[:6]}",
        lat=12.95,
        lng=77.65,
        severity="medium",
        status="dispatched",
        description="Minor traffic incident",
        simulated=True,
    )
    db.add_all([inc1, inc2])
    db.commit()

    try:
        # Filter by severity
        res_crit = client.get("/police/incidents?severity=critical", headers=operator_headers)
        assert res_crit.status_code == 200
        data_crit = res_crit.json()
        assert any(i["id"] == str(inc1.id) for i in data_crit)
        assert not any(i["id"] == str(inc2.id) for i in data_crit)

        # Check simulated: true flag
        assert all(i["simulated"] is True for i in data_crit)

        # Detail endpoint
        res_det = client.get(f"/police/incidents/{inc1.id}", headers=operator_headers)
        assert res_det.status_code == 200
        assert res_det.json()["incident_number"] == inc1.incident_number
        assert res_det.json()["simulated"] is True
    finally:
        db.query(PoliceIncident).filter(PoliceIncident.id.in_([inc1.id, inc2.id])).delete()
        db.commit()


def test_police_incident_status_update(operator_user, operator_headers, db):
    client = TestClient(app)

    inc = PoliceIncident(
        id=uuid.uuid4(),
        user_id=operator_user.id,
        incident_number=f"POL-FLOW-{uuid.uuid4().hex[:6]}",
        lat=12.94,
        lng=77.63,
        severity="high",
        status="new",
        description="Stalking reported on route",
        simulated=True,
    )
    db.add(inc)
    db.commit()

    try:
        # 1. Update to dispatched
        res_disp = client.patch(
            f"/police/incidents/{inc.id}/status",
            json={"status": "dispatched", "dispatched_unit": "PCR-Van-09"},
            headers=operator_headers,
        )
        assert res_disp.status_code == 200
        data_disp = res_disp.json()
        assert data_disp["status"] == "dispatched"
        assert data_disp["dispatched_unit"] == "PCR-Van-09"
        assert data_disp["dispatched_at"] is not None

        # 2. Update to resolved
        res_res = client.patch(
            f"/police/incidents/{inc.id}/status",
            json={"status": "resolved"},
            headers=operator_headers,
        )
        assert res_res.status_code == 200
        data_res = res_res.json()
        assert data_res["status"] == "resolved"
        assert data_res["resolved_at"] is not None
    finally:
        db.query(PoliceIncident).filter(PoliceIncident.id == inc.id).delete()
        db.commit()


def test_police_analytics(operator_user, operator_headers, db):
    client = TestClient(app)

    res = client.get("/police/analytics", headers=operator_headers)
    assert res.status_code == 200
    data = res.json()
    assert "total_incidents" in data
    assert "active_incidents" in data
    assert "resolved_incidents" in data
    assert "by_severity" in data
    assert "by_status" in data
    assert "average_response_time_minutes" in data


def test_police_websocket_connection_and_auth(operator_user, normal_user):
    client = TestClient(app)
    operator_token = create_access_token({"sub": str(operator_user.id)})
    normal_token = create_access_token({"sub": str(normal_user.id)})

    # 1. No token -> Rejected
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/police") as ws:
            pass

    # 2. Civilian user -> Rejected
    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/police?token={normal_token}") as ws:
            pass

    # 3. Operator user -> Connected successfully
    with client.websocket_connect(f"/ws/police?token={operator_token}") as ws:
        ws.send_text("ping")
        resp = ws.receive_text()
        assert resp == "pong"
