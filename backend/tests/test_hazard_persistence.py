import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.db.session import SessionLocal
from app.models.hazard import Hazard
from app.models.user import User
from app.schemas.hazard import HazardCreate, GeoJSONGeometry
from app.services.hazard_service import HazardIngestionService
from app.scripts.make_admin import promote_to_admin



def test_hazard_with_70_char_id(db):
    """Verify that hazards with IDs longer than 64 characters (e.g. 70 chars) are stored successfully."""
    service = HazardIngestionService()
    # 70-character identifier typical of TomTom traffic incidents
    long_id = "tomtom-TTI-" + "a" * 59
    assert len(long_id) == 70

    h = HazardCreate(
        id=long_id,
        type="traffic_incident",
        severity=2,
        confidence=0.85,
        source="tomtom",
        description="TomTom long ID incident test",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.6200, 12.9300]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=3),
    )

    try:
        res = service.deduplicate_and_persist(db, [h])
        assert res.saved == 1
        assert res.skipped == 0

        # Query back from DB
        stored = db.query(Hazard).filter(Hazard.id == long_id).first()
        assert stored is not None
        assert stored.id == long_id
        assert len(stored.id) == 70
    finally:
        db.query(Hazard).filter(Hazard.id == long_id).delete(synchronize_session=False)
        db.commit()


def test_invalid_row_does_not_block_valid_rows(db):
    """Verify that a single bad row is skipped and does NOT reject the whole batch."""
    service = HazardIngestionService()
    id1 = f"haz-valid-1-{uuid.uuid4().hex[:6]}"
    id2_bad = f"haz-bad-2-{uuid.uuid4().hex[:6]}"
    id3 = f"haz-valid-3-{uuid.uuid4().hex[:6]}"

    h1 = HazardCreate(
        id=id1,
        type="water_logging",
        severity=2,
        confidence=0.8,
        source="open_meteo",
        description="Valid hazard 1",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.5800, 12.9600]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )

    # Bad hazard: Invalid GeoJSON coordinates structure that fails shapely/geometry conversion
    # or severity violation
    h2_bad = HazardCreate(
        id=id2_bad,
        type="accident",
        severity=3,
        confidence=0.9,
        source="tomtom",
        description="Invalid geometry row",
        geometry=GeoJSONGeometry(type="Point", coordinates="invalid_coords_string"),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )

    h3 = HazardCreate(
        id=id3,
        type="road_closure",
        severity=4,
        confidence=0.95,
        source="tomtom",
        description="Valid hazard 3",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.6300, 12.9200]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=3),
    )

    try:
        res = service.deduplicate_and_persist(db, [h1, h2_bad, h3])
        assert res.saved == 2
        assert res.skipped == 1

        # Both valid hazards must be in the database
        assert db.query(Hazard).filter(Hazard.id == id1).first() is not None
        assert db.query(Hazard).filter(Hazard.id == id3).first() is not None
        # Bad hazard must not be in the database
        assert db.query(Hazard).filter(Hazard.id == id2_bad).first() is None
    finally:
        db.query(Hazard).filter(Hazard.id.in_([id1, id2_bad, id3])).delete(synchronize_session=False)
        db.commit()


def test_auth_register_ignores_public_admin_role(client, db):
    """POST /auth/register must NOT accept 'role': 'admin' from public requests."""
    test_email = f"attacker-{uuid.uuid4().hex[:6]}@example.com"
    payload = {
        "name": "Attacker",
        "email": test_email,
        "password": "Password123!",
        "role": "admin",
    }

    try:
        res = client.post("/auth/register", json=payload)
        assert res.status_code == 201
        data = res.json()
        assert data["user"]["role"] == "user"

        user = db.query(User).filter(User.email == test_email).first()
        assert user is not None
        assert user.role == "user"
    finally:
        db.query(User).filter(User.email == test_email).delete()
        db.commit()


def test_auth_register_grants_admin_for_admin_emails(client, db):
    """Users whose email is listed in ADMIN_EMAILS are granted admin role on registration."""
    test_email = f"official-admin-{uuid.uuid4().hex[:6]}@rakshapath.org"
    original_admin_emails = list(settings.ADMIN_EMAILS)
    settings.ADMIN_EMAILS.append(test_email)

    payload = {
        "name": "Official Admin",
        "email": test_email,
        "password": "Password123!",
    }

    try:
        res = client.post("/auth/register", json=payload)
        assert res.status_code == 201
        data = res.json()
        assert data["user"]["role"] == "admin"

        user = db.query(User).filter(User.email == test_email).first()
        assert user is not None
        assert user.role == "admin"
    finally:
        settings.ADMIN_EMAILS = original_admin_emails
        db.query(User).filter(User.email == test_email).delete()
        db.commit()


def test_make_admin_cli_promotion(db):
    """Verify that promote_to_admin successfully changes a user's role to admin."""
    test_email = f"promote-{uuid.uuid4().hex[:6]}@test.com"
    user = User(
        name="Candidate",
        email=test_email,
        password_hash="fakehash",
        role="user",
    )
    db.add(user)
    db.commit()

    try:
        assert user.role == "user"
        success = promote_to_admin(test_email, db=db)
        assert success is True

        db.refresh(user)
        assert user.role == "admin"
    finally:
        db.query(User).filter(User.email == test_email).delete()
        db.commit()


def test_db_level_failed_row_savepoint_rollback_and_session_usable(db):
    """
    Verify that a row triggering a database-level error (e.g. ID exceeding VARCHAR(128))
    is rolled back cleanly at its savepoint, is skipped without poisoning the session,
    allows other valid rows to be committed, and leaves the session fully usable without PendingRollbackError.
    """
    service = HazardIngestionService()
    valid_id_1 = f"haz-ok1-{uuid.uuid4().hex[:6]}"
    oversized_bad_id = "tomtom-bad-" + "x" * 200  # 211 characters > VARCHAR(128)
    valid_id_2 = f"haz-ok2-{uuid.uuid4().hex[:6]}"

    h1 = HazardCreate(
        id=valid_id_1,
        type="traffic_incident",
        severity=1,
        confidence=0.8,
        source="tomtom",
        description="Valid hazard before bad row",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.5900, 12.9700]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    h_bad = HazardCreate(
        id=oversized_bad_id,
        type="accident",
        severity=3,
        confidence=0.9,
        source="tomtom",
        description="Hazard with 211-char ID that fails PostgreSQL VARCHAR(128)",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.6000, 12.9800]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )
    h2 = HazardCreate(
        id=valid_id_2,
        type="water_logging",
        severity=2,
        confidence=0.85,
        source="tomtom",
        description="Valid hazard after bad row",
        geometry=GeoJSONGeometry(type="Point", coordinates=[77.6100, 12.9900]),
        created_at=datetime.now(timezone.utc),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
    )

    try:
        # Deduplicate and persist the batch
        res = service.deduplicate_and_persist(db, [h1, h_bad, h2])
        assert res.saved == 2
        assert res.skipped == 1

        # Verify valid rows were saved in DB
        assert db.query(Hazard).filter(Hazard.id == valid_id_1).first() is not None
        assert db.query(Hazard).filter(Hazard.id == valid_id_2).first() is not None
        assert db.query(Hazard).filter(Hazard.id == oversized_bad_id).first() is None

        # Verify session is still completely healthy and not in PendingRollbackError
        # Running another query or operation should succeed cleanly
        active_hazards = service.get_active_hazards(db)
        assert any(h.id == valid_id_1 for h in active_hazards)
        assert any(h.id == valid_id_2 for h in active_hazards)
    finally:
        db.query(Hazard).filter(Hazard.id.in_([valid_id_1, valid_id_2])).delete(synchronize_session=False)
        db.commit()


def test_secrets_are_redacted_from_error_logs():
    """Verify that sensitive API keys and query parameters are redacted from logs and errors."""
    from app.core.security import redact_secrets

    msg = "Request to https://api.tomtom.com/traffic?key=SECRET_KEY_12345&bbox=77,12,78,13 failed"
    redacted = redact_secrets(msg, extra_secrets="SECRET_KEY_12345")
    assert "SECRET_KEY_12345" not in redacted
    assert "key=[REDACTED]" in redacted

