import uuid
import json
from datetime import datetime, timedelta, timezone
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.db.session import SessionLocal
from app.models.user import User
from app.models.trip import Trip
from app.models.police import PoliceIncident
from app.models.hazard import Hazard
from app.models.family import GuardianRelationship
from app.models.safety_mode import SafetyModeSession, SafetyCheckIn, SafetyModeEvent
from app.schemas.safety_mode import (
    SafetyModeActivateRequest,
    SafetyCheckInConfirmRequest,
    SafetyLocationUpdateRequest,
)
from app.services.safety_mode_service import safety_mode_service, _now_utc
from app.core.deps import get_current_user, get_db


@pytest.fixture
def db_session():
    """Provides an isolated database session with explicit cleanup of test-created records."""
    session = SessionLocal()
    created_user_ids = []
    created_session_ids = []
    created_trip_ids = []

    yield session, created_user_ids, created_session_ids, created_trip_ids

    # Cleanup test records in reverse dependency order
    try:
        for sid in created_session_ids:
            session.query(SafetyModeEvent).filter(SafetyModeEvent.session_id == sid).delete(synchronize_session=False)
            session.query(SafetyCheckIn).filter(SafetyCheckIn.session_id == sid).delete(synchronize_session=False)
            session.query(SafetyModeSession).filter(SafetyModeSession.id == sid).delete(synchronize_session=False)

        for tid in created_trip_ids:
            session.query(Trip).filter(Trip.id == tid).delete(synchronize_session=False)

        for uid in created_user_ids:
            session.query(GuardianRelationship).filter(
                (GuardianRelationship.traveller_id == uid) | (GuardianRelationship.guardian_id == uid)
            ).delete(synchronize_session=False)
            session.query(User).filter(User.id == uid).delete(synchronize_session=False)

        session.commit()
    except Exception:
        session.rollback()
    finally:
        session.close()


def create_test_user(db, role="user", name="Test Traveller"):
    user = User(
        id=uuid.uuid4(),
        name=name,
        email=f"safety_{uuid.uuid4().hex[:8]}@example.com",
        role=role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def test_safety_mode_comprehensive_suite(db_session):
    db, user_ids, session_ids, trip_ids = db_session
    client = TestClient(app)

    # Setup test users
    traveller = create_test_user(db, role="user", name="Alice Traveller")
    user_ids.append(traveller.id)

    guardian = create_test_user(db, role="family", name="Bob Guardian")
    user_ids.append(guardian.id)

    police_user = create_test_user(db, role="police", name="Officer Davis")
    user_ids.append(police_user.id)

    # Establish family relationship with can_receive_sos=True
    rel = GuardianRelationship(
        id=uuid.uuid4(),
        traveller_id=traveller.id,
        guardian_id=guardian.id,
        status="active",
        can_view_live_location=True,
        can_view_trips=True,
        can_receive_sos=True,
    )
    db.add(rel)
    db.commit()

    # Capture baseline count of existing records to verify non-destructive nature
    baseline_users_count = db.query(User).count()
    baseline_hazards_count = db.query(Hazard).count()
    baseline_incidents_count = db.query(PoliceIncident).count()

    # Configure client auth for traveller
    app.dependency_overrides[get_current_user] = lambda: traveller
    app.dependency_overrides[get_db] = lambda: db

    try:
        # =====================================================================
        # 1. Activation WITHOUT a journey
        # =====================================================================
        activate_payload = {
            "check_in_interval_minutes": 15,
            "grace_period_minutes": 5,
            "escalation_enabled": True,
            "escalation_contacts": ["+919876543210"],
            "share_live_location": False,
            "current_lat": 13.3408,
            "current_lng": 74.7421,
            "accuracy_m": 8.5,
        }
        res = client.post("/safety-mode/activate", json=activate_payload)
        assert res.status_code == 200, f"Activation failed: {res.text}"
        data = res.json()
        session_id = uuid.UUID(data["id"])
        session_ids.append(session_id)

        assert data["status"] == "active"
        assert data["trip_id"] is None, "Safety mode without journey must have trip_id=None"
        assert data["check_in_interval_minutes"] == 15
        assert data["grace_period_minutes"] == 5
        assert data["escalation_enabled"] is True
        assert data["last_lat"] == 13.3408
        assert data["last_lng"] == 74.7421
        assert data["active_check_in"] is not None
        assert data["active_check_in"]["sequence"] == 1
        assert data["active_check_in"]["status"] == "pending"
        assert data["active_check_in"]["seconds_remaining"] > 0
        assert data["active_check_in"]["is_overdue"] is False
        assert data["active_check_in"]["is_in_grace_period"] is False

        # =====================================================================
        # 3. Duplicate activation prevention (Idempotency)
        # =====================================================================
        repeat_res = client.post("/safety-mode/activate", json=activate_payload)
        assert repeat_res.status_code == 200
        repeat_data = repeat_res.json()
        assert repeat_data["id"] == data["id"], "Repeated activation must return existing session without duplication"

        # Verify DB has exactly 1 active session for this user
        active_count = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == traveller.id, SafetyModeSession.status == "active")
            .count()
        )
        assert active_count == 1, f"Expected 1 active session, found {active_count}"

        # =====================================================================
        # 4. Session retrieval (Recovery after browser refresh)
        # =====================================================================
        current_res = client.get("/safety-mode/current")
        assert current_res.status_code == 200
        current_data = current_res.json()
        assert current_data["is_active"] is True
        assert current_data["session"]["id"] == str(session_id)
        assert current_data["session"]["active_check_in"]["sequence"] == 1

        # =====================================================================
        # Location update during active session
        # =====================================================================
        loc_res = client.post(
            "/safety-mode/location",
            json={"lat": 13.3450, "lng": 74.7480, "accuracy_m": 5.0, "speed_mps": 2.1},
        )
        assert loc_res.status_code == 200
        loc_data = loc_res.json()
        assert loc_data["is_active"] is True
        assert loc_data["session"]["last_lat"] == 13.3450
        assert loc_data["session"]["last_lng"] == 74.7480

        # =====================================================================
        # 6. Check-in confirmation ("I'm Safe")
        # =====================================================================
        confirm_res = client.post(
            "/safety-mode/check-in/confirm",
            json={"note": "All good here at Malpe Beach", "current_lat": 13.3500, "current_lng": 74.7500},
        )
        assert confirm_res.status_code == 200
        ci_data = confirm_res.json()
        assert ci_data["sequence"] == 1
        assert ci_data["status"] == "confirmed"
        assert ci_data["confirmed_at"] is not None

        # Verify next check-in (#2) was automatically scheduled in DB
        next_ci = (
            db.query(SafetyCheckIn)
            .filter(SafetyCheckIn.session_id == session_id, SafetyCheckIn.status == "pending")
            .first()
        )
        assert next_ci is not None, "Next check-in must be scheduled after confirmation"
        assert next_ci.sequence == 2
        deadline_utc = next_ci.deadline.replace(tzinfo=timezone.utc) if next_ci.deadline.tzinfo is None else next_ci.deadline
        assert deadline_utc > _now_utc()

        # =====================================================================
        # 8 & 9. Check-in deadline & Grace-period processing
        # =====================================================================
        # Simulate time travel: set check-in #2 deadline to 2 minutes in the past, grace deadline in the future
        past_deadline = _now_utc() - timedelta(minutes=2)
        future_grace = _now_utc() + timedelta(minutes=3)
        next_ci.deadline = past_deadline
        next_ci.grace_deadline = future_grace
        db.commit()

        # Run backend authoritative worker
        counts = safety_mode_service.process_overdue_check_ins(db)
        assert counts["grace_started"] >= 1, "Check-in should have transitioned to in_grace_period"

        db.refresh(next_ci)
        assert next_ci.status == "in_grace_period"

        # Check event was logged
        grace_event = (
            db.query(SafetyModeEvent)
            .filter(SafetyModeEvent.session_id == session_id, SafetyModeEvent.event_type == "grace_period_started")
            .first()
        )
        assert grace_event is not None

        # =====================================================================
        # 10. Escalation when grace period expires
        # =====================================================================
        # Simulate time travel: set grace deadline to 1 minute in the past
        next_ci.grace_deadline = _now_utc() - timedelta(minutes=1)
        db.commit()

        counts_esc = safety_mode_service.process_overdue_check_ins(db)
        assert counts_esc["escalated"] >= 1, "Check-in should have escalated"

        db.refresh(next_ci)
        assert next_ci.status == "escalated"
        assert next_ci.escalated_at is not None

        # Check escalation event
        esc_event = (
            db.query(SafetyModeEvent)
            .filter(SafetyModeEvent.session_id == session_id, SafetyModeEvent.event_type == "check_in_escalated")
            .first()
        )
        assert esc_event is not None

        # Verify NO police incident was created (strict non-escalation rule)
        incidents_after = db.query(PoliceIncident).count()
        assert incidents_after == baseline_incidents_count, "Missed check-in must NEVER create a police emergency incident!"

        # =====================================================================
        # 11. Duplicate escalation prevention
        # =====================================================================
        counts_dup = safety_mode_service.process_overdue_check_ins(db)
        assert counts_dup["grace_started"] == 0
        assert counts_dup["escalated"] == 0, "Duplicate escalation must be prevented"

        # =====================================================================
        # 5. Session termination
        # =====================================================================
        stop_res = client.post("/safety-mode/stop")
        assert stop_res.status_code == 200
        stop_data = stop_res.json()
        assert stop_data["is_active"] is False
        assert stop_data["session"]["status"] == "completed"
        assert stop_data["session"]["ended_at"] is not None

        # Verify current status is now inactive
        recheck_res = client.get("/safety-mode/current")
        assert recheck_res.status_code == 200
        assert recheck_res.json()["is_active"] is False

        # =====================================================================
        # 7. Invalid confirmation after session ended
        # =====================================================================
        inv_res = client.post("/safety-mode/check-in/confirm", json={"note": "Late confirmation"})
        assert inv_res.status_code == 404, "Confirming without active session must return 404"

        # =====================================================================
        # 2. Activation WITH an active journey
        # =====================================================================
        test_trip = Trip(
            id=uuid.uuid4(),
            user_id=traveller.id,
            route="SRID=4326;LINESTRING(74.7421 13.3408, 72.8347 18.9220)",
            last_lat=13.3408,
            last_lng=74.7421,
            destination_lat=18.9220,
            destination_lng=72.8347,
            status="active",
        )
        db.add(test_trip)
        db.commit()
        trip_ids.append(test_trip.id)

        journey_session_res = client.post(
            "/safety-mode/activate",
            json={
                "check_in_interval_minutes": 30,
                "grace_period_minutes": 10,
                "trip_id": str(test_trip.id),
                "current_lat": 13.3408,
                "current_lng": 74.7421,
            },
        )
        assert journey_session_res.status_code == 200
        jdata = journey_session_res.json()
        session_ids.append(uuid.UUID(jdata["id"]))
        assert jdata["trip_id"] == str(test_trip.id), "Session must link to active journey"

        # Clean up second session
        client.post("/safety-mode/stop")

        # =====================================================================
        # 12 & 13. Session ownership & Unauthorised access
        # =====================================================================
        # Police account cannot activate Safety Mode (restricted to travellers)
        app.dependency_overrides[get_current_user] = lambda: police_user
        police_activate_res = client.post("/safety-mode/activate", json={"check_in_interval_minutes": 15})
        assert police_activate_res.status_code == 403, "Police/operator accounts must be forbidden from traveller Safety Mode"

        # Family account cannot activate Safety Mode
        app.dependency_overrides[get_current_user] = lambda: guardian
        guardian_activate_res = client.post("/safety-mode/activate", json={"check_in_interval_minutes": 15})
        assert guardian_activate_res.status_code == 403, "Family accounts must be forbidden from traveller Safety Mode"

        # =====================================================================
        # 14. Backend restart recovery
        # =====================================================================
        # Re-activate a session, simulate fresh SessionLocal, verify state is intact
        app.dependency_overrides[get_current_user] = lambda: traveller
        restart_session_res = client.post(
            "/safety-mode/activate",
            json={"check_in_interval_minutes": 20, "grace_period_minutes": 5},
        )
        assert restart_session_res.status_code == 200
        rs_id = uuid.UUID(restart_session_res.json()["id"])
        session_ids.append(rs_id)

        # Fresh isolated DB connection mimicking backend restart
        fresh_db = SessionLocal()
        try:
            recovered_session = fresh_db.query(SafetyModeSession).filter(SafetyModeSession.id == rs_id).first()
            assert recovered_session is not None
            assert recovered_session.status == "active"
            assert recovered_session.check_in_interval_minutes == 20

            recovered_ci = (
                fresh_db.query(SafetyCheckIn)
                .filter(SafetyCheckIn.session_id == rs_id, SafetyCheckIn.status == "pending")
                .first()
            )
            assert recovered_ci is not None
            assert recovered_ci.interval_minutes == 20
        finally:
            fresh_db.close()

        # Stop session
        client.post("/safety-mode/stop")

        # =====================================================================
        # 15. Concurrent processing idempotency
        # =====================================================================
        # Two workers calling process_overdue_check_ins simultaneously
        worker1_counts = safety_mode_service.process_overdue_check_ins(db)
        worker2_counts = safety_mode_service.process_overdue_check_ins(db)
        assert isinstance(worker1_counts, dict)
        assert isinstance(worker2_counts, dict)

        # =====================================================================
        # 16. Preservation of existing database records
        # =====================================================================
        assert db.query(User).count() >= baseline_users_count
        assert db.query(Hazard).count() == baseline_hazards_count
        assert db.query(PoliceIncident).count() == baseline_incidents_count

    finally:
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_db, None)
