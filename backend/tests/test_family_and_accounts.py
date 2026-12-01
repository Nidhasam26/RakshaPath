import uuid
from datetime import datetime, timedelta
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.core.deps import get_db
from app.core.security import hash_password, create_access_token
from app.db.session import Base
from app.models.user import User
from app.models.family import AccountAuditLog, GuardianInvitation, GuardianRelationship
from app.models.trip import Trip
from app.models.sos import SOSAlert
from shapely.geometry import LineString
from geoalchemy2.shape import from_shape


# In-memory SQLite for isolated unit/integration tests
TEST_DB_URL = "sqlite:///:memory:"
test_engine = create_engine(
    TEST_DB_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestSession = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(autouse=True)
def setup_database():
    test_tables = [
        User.__table__,
        GuardianInvitation.__table__,
        GuardianRelationship.__table__,
        AccountAuditLog.__table__,
    ]
    Base.metadata.create_all(bind=test_engine, tables=test_tables, checkfirst=True)
    yield
    Base.metadata.drop_all(bind=test_engine, tables=test_tables, checkfirst=True)


@pytest.fixture
def client():
    def override_get_db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def seed_users():
    db = TestSession()
    traveller = User(
        id=uuid.uuid4(),
        name="Priya Sharma",
        email="priya@example.com",
        phone="+919876543210",
        password_hash=hash_password("password123"),
        role="user",
        is_active=True,
    )
    guardian = User(
        id=uuid.uuid4(),
        name="Rohan Sharma",
        email="rohan@example.com",
        phone="+919876543211",
        password_hash=hash_password("password123"),
        role="user",
        is_active=True,
    )
    admin = User(
        id=uuid.uuid4(),
        name="Admin Chief",
        email="admin@rakshapath.org",
        phone="+919876543212",
        password_hash=hash_password("adminpass123"),
        role="admin",
        is_active=True,
    )
    db.add_all([traveller, guardian, admin])
    db.commit()
    db.refresh(traveller)
    db.refresh(guardian)
    db.refresh(admin)
    db.close()
    return traveller, guardian, admin


def auth_header(user: User):
    token = create_access_token(data={"sub": str(user.id), "role": user.role, "name": user.name})
    return {"Authorization": f"Bearer {token}"}


# ==========================================================
# 1. FAMILY GUARDIAN INVITATION WORKFLOW TESTS
# ==========================================================

def test_create_and_accept_invitation(client, seed_users):
    traveller, guardian, _ = seed_users
    traveller_headers = auth_header(traveller)
    guardian_headers = auth_header(guardian)

    # 1. Traveller creates invitation
    create_res = client.post(
        "/family/invitations",
        json={"invitee_email": "rohan@example.com", "duration_days": 7},
        headers=traveller_headers,
    )
    assert create_res.status_code == 201
    data = create_res.json()
    assert data["invitee_email"] == "rohan@example.com"
    assert data["status"] == "pending"
    raw_token = data["invitation_token"]
    assert raw_token is not None

    # 2. Guardian accepts invitation using token
    accept_res = client.post(
        "/family/invitations/accept",
        json={"token": raw_token},
        headers=guardian_headers,
    )
    assert accept_res.status_code == 200
    rel_data = accept_res.json()
    assert rel_data["status"] == "active"
    assert rel_data["traveller_id"] == str(traveller.id)
    assert rel_data["guardian_id"] == str(guardian.id)

    # 3. Check connected guardians on traveller side
    guardians_res = client.get("/family/guardians", headers=traveller_headers)
    assert guardians_res.status_code == 200
    g_list = guardians_res.json()
    assert len(g_list) == 1
    assert g_list[0]["guardian_id"] == str(guardian.id)

    # 4. Check connected travellers on guardian side
    travellers_res = client.get("/family/connected-travellers", headers=guardian_headers)
    assert travellers_res.status_code == 200
    t_list = travellers_res.json()
    assert len(t_list) == 1
    assert t_list[0]["traveller_id"] == str(traveller.id)


def test_reject_reused_and_invalid_tokens(client, seed_users):
    traveller, guardian, _ = seed_users
    traveller_headers = auth_header(traveller)
    guardian_headers = auth_header(guardian)

    # Create invitation
    res = client.post(
        "/family/invitations",
        json={"invitee_email": "rohan@example.com", "duration_days": 7},
        headers=traveller_headers,
    )
    raw_token = res.json()["invitation_token"]

    # Reject invalid token
    invalid_res = client.post(
        "/family/invitations/accept",
        json={"token": "invalid_fake_token_12345"},
        headers=guardian_headers,
    )
    assert invalid_res.status_code == 400

    # Accept once successfully
    accept_res = client.post(
        "/family/invitations/accept",
        json={"token": raw_token},
        headers=guardian_headers,
    )
    assert accept_res.status_code == 200

    # Rejection on reuse
    reuse_res = client.post(
        "/family/invitations/accept",
        json={"token": raw_token},
        headers=guardian_headers,
    )
    assert reuse_res.status_code == 400
    assert "already been accepted" in reuse_res.json()["detail"].lower()


def test_reject_self_invitation(client, seed_users):
    traveller, _, _ = seed_users
    traveller_headers = auth_header(traveller)

    res = client.post(
        "/family/invitations",
        json={"invitee_email": "rohan@example.com", "duration_days": 7},
        headers=traveller_headers,
    )
    raw_token = res.json()["invitation_token"]

    # Attempting to accept own invitation
    self_res = client.post(
        "/family/invitations/accept",
        json={"token": raw_token},
        headers=traveller_headers,
    )
    assert self_res.status_code == 400
    assert "own" in self_res.json()["detail"].lower()


def test_revoke_invitation(client, seed_users):
    traveller, guardian, _ = seed_users
    traveller_headers = auth_header(traveller)
    guardian_headers = auth_header(guardian)

    res = client.post(
        "/family/invitations",
        json={"invitee_email": "rohan@example.com", "duration_days": 7},
        headers=traveller_headers,
    )
    inv_id = res.json()["id"]
    raw_token = res.json()["invitation_token"]

    # Revoke
    revoke_res = client.post(f"/family/invitations/{inv_id}/revoke", headers=traveller_headers)
    assert revoke_res.status_code == 200
    assert revoke_res.json()["status"] == "revoked"

    # Attempt to accept revoked invitation
    accept_res = client.post(
        "/family/invitations/accept",
        json={"token": raw_token},
        headers=guardian_headers,
    )
    assert accept_res.status_code == 400
    assert "revoked" in accept_res.json()["detail"].lower()


# ==========================================================
# 2. POLICE & OPERATOR PROVISIONING AND STATUS TESTS
# ==========================================================

def test_admin_provisions_police_account(client, seed_users):
    traveller, _, admin = seed_users
    admin_headers = auth_header(admin)
    traveller_headers = auth_header(traveller)

    # 1. Non-admin cannot provision police accounts
    unauth_res = client.post(
        "/admin/police-accounts",
        json={
            "name": "Inspector Kumar",
            "email": "kumar@police.gov.in",
            "phone": "+919111122222",
            "password": "officerpassword123",
            "role": "police",
            "badge_number": "KA-BLR-041",
            "station": "Indiranagar Police Station",
        },
        headers=traveller_headers,
    )
    assert unauth_res.status_code == 403

    # 2. Admin successfully provisions police account
    res = client.post(
        "/admin/police-accounts",
        json={
            "name": "Inspector Kumar",
            "email": "kumar@police.gov.in",
            "phone": "+919111122222",
            "password": "officerpassword123",
            "role": "police",
            "badge_number": "KA-BLR-041",
            "station": "Indiranagar Police Station",
        },
        headers=admin_headers,
    )
    assert res.status_code == 201
    police_data = res.json()
    assert police_data["role"] == "police"
    assert police_data["is_active"] is True

    # 3. Newly provisioned officer can log in
    login_res = client.post(
        "/auth/login",
        json={"identifier": "kumar@police.gov.in", "password": "officerpassword123"},
    )
    assert login_res.status_code == 200
    assert login_res.json()["user"]["role"] == "police"


def test_account_deactivation_blocks_access(client, seed_users):
    traveller, _, admin = seed_users
    admin_headers = auth_header(admin)
    traveller_headers = auth_header(traveller)

    # Deactivate traveller account
    deact_res = client.patch(
        f"/admin/accounts/{traveller.id}/status",
        json={"is_active": False, "reason": "Administrative suspension"},
        headers=admin_headers,
    )
    assert deact_res.status_code == 200
    assert deact_res.json()["is_active"] is False

    # Attempt authenticated request with deactivated user
    req_res = client.get("/me", headers=traveller_headers)
    assert req_res.status_code == 403
    assert "deactivated" in req_res.json()["detail"].lower()


# ==========================================================
# 3. USER ACCOUNT MANAGEMENT TESTS
# ==========================================================

def test_user_update_profile(client, seed_users):
    traveller, _, _ = seed_users
    headers = auth_header(traveller)

    res = client.patch(
        "/users/me",
        json={"name": "Priya Sharma Patel", "phone": "+919876543999"},
        headers=headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["name"] == "Priya Sharma Patel"
    assert data["phone"] == "+919876543999"


def test_user_change_password(client, seed_users):
    traveller, _, _ = seed_users
    headers = auth_header(traveller)

    # 1. Reject incorrect current password
    bad_res = client.post(
        "/users/me/change-password",
        json={"current_password": "wrongpassword", "new_password": "newsecurepassword123"},
        headers=headers,
    )
    assert bad_res.status_code == 400
    assert "current password is incorrect" in bad_res.json()["detail"].lower()

    # 2. Successfully change password
    good_res = client.post(
        "/users/me/change-password",
        json={"current_password": "password123", "new_password": "newsecurepassword123"},
        headers=headers,
    )
    assert good_res.status_code == 200

    # 3. Login with new password succeeds
    login_res = client.post(
        "/auth/login",
        json={"identifier": "priya@example.com", "password": "newsecurepassword123"},
    )
    assert login_res.status_code == 200
