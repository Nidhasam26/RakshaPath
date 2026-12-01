import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any, Tuple
from sqlalchemy.orm import Session
from sqlalchemy import text

from app.models.safety_mode import SafetyModeSession, SafetyCheckIn, SafetyModeEvent
from app.models.user import User
from app.models.family import GuardianRelationship
from app.models.live_share import LiveLocationShare
from app.schemas.safety_mode import (
    SafetyModeActivateRequest,
    SafetyCheckInConfirmRequest,
    SafetyLocationUpdateRequest,
    SafetyCheckInResponse,
    SafetyModeSessionResponse,
    SafetyModeEventResponse,
    SafetyModeStatusResponse,
)
from app.services.notification_service import notification_service
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


def _now_utc() -> datetime:
    """Return timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


class SafetyModeService:
    """
    Authoritative service managing persistent Safety Mode sessions,
    scheduled check-ins, grace periods, atomic state transitions, and escalation workflows.
    """

    def _map_check_in_response(self, ci: SafetyCheckIn) -> SafetyCheckInResponse:
        now = _now_utc()
        deadline = ci.deadline.replace(tzinfo=timezone.utc) if ci.deadline.tzinfo is None else ci.deadline
        grace_deadline = ci.grace_deadline.replace(tzinfo=timezone.utc) if ci.grace_deadline.tzinfo is None else ci.grace_deadline
        secs_remaining = int(max(0, (deadline - now).total_seconds()))
        is_overdue = now >= deadline
        is_in_grace = ci.status == "in_grace_period" or (is_overdue and now < grace_deadline and ci.status == "pending")

        return SafetyCheckInResponse(
            id=ci.id,
            session_id=ci.session_id,
            sequence=ci.sequence,
            interval_minutes=ci.interval_minutes,
            grace_minutes=ci.grace_minutes,
            deadline=ci.deadline,
            grace_deadline=ci.grace_deadline,
            seconds_remaining=secs_remaining,
            is_overdue=is_overdue,
            is_in_grace_period=is_in_grace,
            status=ci.status,
            confirmed_at=ci.confirmed_at,
            escalated_at=ci.escalated_at,
        )

    def _map_session_response(self, session: SafetyModeSession, db: Session) -> SafetyModeSessionResponse:
        # Find active check-in
        active_ci = (
            db.query(SafetyCheckIn)
            .filter(
                SafetyCheckIn.session_id == session.id,
                SafetyCheckIn.status.in_(["pending", "due", "in_grace_period"]),
            )
            .order_by(SafetyCheckIn.sequence.desc())
            .first()
        )

        # Recent events
        events = (
            db.query(SafetyModeEvent)
            .filter(SafetyModeEvent.session_id == session.id)
            .order_by(SafetyModeEvent.created_at.desc())
            .limit(10)
            .all()
        )

        contacts = []
        if session.escalation_contacts_json:
            try:
                contacts = json.loads(session.escalation_contacts_json)
            except Exception:
                contacts = []

        live_token = None
        live_url = None
        if session.live_share_id:
            ls = db.query(LiveLocationShare).filter(LiveLocationShare.id == session.live_share_id).first()
            ls_exp = ls.expires_at.replace(tzinfo=timezone.utc) if ls.expires_at.tzinfo is None else ls.expires_at
            if ls and not ls.is_revoked and ls_exp > _now_utc():
                live_url = f"/shared-live/{ls.id}"

        return SafetyModeSessionResponse(
            id=session.id,
            user_id=session.user_id,
            status=session.status,
            check_in_interval_minutes=session.check_in_interval_minutes,
            grace_period_minutes=session.grace_period_minutes,
            escalation_enabled=session.escalation_enabled,
            escalation_contacts=contacts,
            share_live_location=session.share_live_location,
            live_share_id=session.live_share_id,
            live_share_token=live_token,
            live_share_url=live_url,
            trip_id=session.trip_id,
            last_lat=session.last_lat,
            last_lng=session.last_lng,
            last_accuracy_m=session.last_accuracy_m,
            last_location_updated_at=session.last_location_updated_at,
            started_at=session.started_at,
            ended_at=session.ended_at,
            active_check_in=self._map_check_in_response(active_ci) if active_ci else None,
            recent_events=[SafetyModeEventResponse.model_validate(e) for e in events],
        )

    def activate_session(
        self,
        db: Session,
        user: User,
        req: SafetyModeActivateRequest,
    ) -> SafetyModeSessionResponse:
        """
        Activates an independent Safety Mode session.
        Idempotent: If an active session already exists for this user, returns the existing session.
        Works with or without an active journey.
        """
        existing = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == user.id, SafetyModeSession.status == "active")
            .first()
        )
        if existing:
            # Update telemetry if passed
            if req.current_lat is not None and req.current_lng is not None:
                existing.last_lat = req.current_lat
                existing.last_lng = req.current_lng
                existing.last_accuracy_m = req.accuracy_m
                existing.last_location_updated_at = _now_utc()
                db.commit()
                db.refresh(existing)
            logger.info(f"User {user.id} requested activate_session but already has active session {existing.id}.")
            return self._map_session_response(existing, db)

        now = _now_utc()
        deadline = now + timedelta(minutes=req.check_in_interval_minutes)
        grace_deadline = deadline + timedelta(minutes=req.grace_period_minutes)

        contacts_json = json.dumps(req.escalation_contacts) if req.escalation_contacts else None

        session = SafetyModeSession(
            id=uuid.uuid4(),
            user_id=user.id,
            status="active",
            check_in_interval_minutes=req.check_in_interval_minutes,
            grace_period_minutes=req.grace_period_minutes,
            escalation_enabled=req.escalation_enabled,
            escalation_contacts_json=contacts_json,
            share_live_location=req.share_live_location,
            live_share_id=None,
            trip_id=req.trip_id,
            last_lat=req.current_lat,
            last_lng=req.current_lng,
            last_accuracy_m=req.accuracy_m,
            last_location_updated_at=now if (req.current_lat is not None and req.current_lng is not None) else None,
            started_at=now,
        )
        db.add(session)
        db.flush()

        # Create initial check-in
        initial_check_in = SafetyCheckIn(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user.id,
            sequence=1,
            interval_minutes=req.check_in_interval_minutes,
            grace_minutes=req.grace_period_minutes,
            deadline=deadline,
            grace_deadline=grace_deadline,
            status="pending",
            created_at=now,
        )
        db.add(initial_check_in)

        # Audit event
        event = SafetyModeEvent(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user.id,
            event_type="activated",
            details=f"Safety Mode activated. Check-in interval: {req.check_in_interval_minutes}m, grace period: {req.grace_period_minutes}m.",
            created_at=now,
        )
        db.add(event)

        db.commit()
        db.refresh(session)

        logger.info(f"Safety Mode activated for user {user.id}, session {session.id}, first deadline: {deadline}")
        return self._map_session_response(session, db)

    def get_current_session(self, db: Session, user_id: uuid.UUID) -> Optional[SafetyModeSessionResponse]:
        """
        Retrieves user's currently active Safety Mode session from PostgreSQL.
        Enables instant session recovery after browser refresh.
        """
        session = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == user_id, SafetyModeSession.status == "active")
            .first()
        )
        if not session:
            return None
        return self._map_session_response(session, db)

    def stop_session(self, db: Session, user_id: uuid.UUID) -> Optional[SafetyModeSessionResponse]:
        """
        Terminates the user's active Safety Mode session.
        Only the session owner can terminate their session.
        """
        session = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == user_id, SafetyModeSession.status == "active")
            .first()
        )
        if not session:
            return None

        now = _now_utc()
        session.status = "completed"
        session.ended_at = now

        # Cancel any pending/due check-ins
        pending_check_ins = (
            db.query(SafetyCheckIn)
            .filter(
                SafetyCheckIn.session_id == session.id,
                SafetyCheckIn.status.in_(["pending", "due", "in_grace_period"]),
            )
            .all()
        )
        for ci in pending_check_ins:
            ci.status = "cancelled"

        # Audit event
        event = SafetyModeEvent(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user_id,
            event_type="stopped",
            details="Safety Mode stopped by user.",
            created_at=now,
        )
        db.add(event)

        db.commit()
        db.refresh(session)
        logger.info(f"Safety Mode session {session.id} stopped for user {user_id}.")
        return self._map_session_response(session, db)

    def confirm_check_in(
        self,
        db: Session,
        user_id: uuid.UUID,
        req: SafetyCheckInConfirmRequest,
    ) -> SafetyCheckInResponse:
        """
        Traveller confirms wellbeing ("I'm Safe").
        Marks current check-in confirmed and schedules the next check-in deadline.
        """
        session = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == user_id, SafetyModeSession.status == "active")
            .first()
        )
        if not session:
            raise ValueError("No active Safety Mode session found.")

        # Find the active check-in
        current_ci = (
            db.query(SafetyCheckIn)
            .filter(
                SafetyCheckIn.session_id == session.id,
                SafetyCheckIn.status.in_(["pending", "due", "in_grace_period"]),
            )
            .order_by(SafetyCheckIn.sequence.desc())
            .first()
        )
        if not current_ci:
            raise ValueError("No pending safety check-in found to confirm.")

        now = _now_utc()
        current_ci.status = "confirmed"
        current_ci.confirmed_at = now

        # Update telemetry if provided
        if req.current_lat is not None and req.current_lng is not None:
            session.last_lat = req.current_lat
            session.last_lng = req.current_lng
            session.last_accuracy_m = req.accuracy_m
            session.last_location_updated_at = now

        # Record confirmation event
        note_str = f": {req.note}" if req.note else ""
        confirm_event = SafetyModeEvent(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user_id,
            event_type="check_in_confirmed",
            details=f"Check-in #{current_ci.sequence} confirmed by user (I am safe){note_str}.",
            created_at=now,
        )
        db.add(confirm_event)

        # Schedule the next check-in
        next_deadline = now + timedelta(minutes=session.check_in_interval_minutes)
        next_grace = next_deadline + timedelta(minutes=session.grace_period_minutes)
        next_ci = SafetyCheckIn(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user_id,
            sequence=current_ci.sequence + 1,
            interval_minutes=session.check_in_interval_minutes,
            grace_minutes=session.grace_period_minutes,
            deadline=next_deadline,
            grace_deadline=next_grace,
            status="pending",
            created_at=now,
        )
        db.add(next_ci)

        schedule_event = SafetyModeEvent(
            id=uuid.uuid4(),
            session_id=session.id,
            user_id=user_id,
            event_type="check_in_scheduled",
            details=f"Next check-in #{next_ci.sequence} scheduled for {next_deadline.strftime('%H:%M:%S')} UTC.",
            created_at=now,
        )
        db.add(schedule_event)

        db.commit()
        db.refresh(current_ci)
        logger.info(f"User {user_id} confirmed check-in #{current_ci.sequence}. Next scheduled at {next_deadline}.")
        return self._map_check_in_response(current_ci)

    def update_location(
        self,
        db: Session,
        user_id: uuid.UUID,
        req: SafetyLocationUpdateRequest,
    ) -> Optional[SafetyModeSessionResponse]:
        """
        Streams device GPS coordinates to the active Safety Mode session.
        Only updates if an active session exists for this user.
        """
        session = (
            db.query(SafetyModeSession)
            .filter(SafetyModeSession.user_id == user_id, SafetyModeSession.status == "active")
            .first()
        )
        if not session:
            return None

        now = _now_utc()
        session.last_lat = req.lat
        session.last_lng = req.lng
        session.last_accuracy_m = req.accuracy_m
        session.last_speed_mps = req.speed_mps
        session.last_location_updated_at = now

        db.commit()
        db.refresh(session)
        return self._map_session_response(session, db)

    def process_overdue_check_ins(self, db: Session) -> Dict[str, int]:
        """
        Authoritative periodic worker:
        1. Transitions check-ins whose deadline has passed to 'in_grace_period'.
        2. Transitions check-ins whose grace period has expired to 'escalated'.
        3. Dispatches notifications to authorized family guardians/contacts.
        4. Strict safety rule: A missed check-in NEVER creates a police incident.
        Uses database row-locking (SKIP LOCKED) to prevent duplicate processing across workers.
        """
        now = _now_utc()
        counts = {"grace_started": 0, "escalated": 0}

        # Step 1: Detect check-ins entering grace period (deadline passed, grace deadline not yet passed)
        try:
            due_check_ins = (
                db.query(SafetyCheckIn)
                .join(SafetyModeSession, SafetyCheckIn.session_id == SafetyModeSession.id)
                .filter(
                    SafetyModeSession.status == "active",
                    SafetyCheckIn.status == "pending",
                    SafetyCheckIn.deadline <= now,
                    SafetyCheckIn.grace_deadline > now,
                )
                .with_for_update(skip_locked=True)
                .all()
            )

            for ci in due_check_ins:
                ci.status = "in_grace_period"
                event = SafetyModeEvent(
                    id=uuid.uuid4(),
                    session_id=ci.session_id,
                    user_id=ci.user_id,
                    event_type="grace_period_started",
                    details=f"Check-in #{ci.sequence} deadline reached. Grace period started ({ci.grace_minutes}m).",
                    created_at=now,
                )
                db.add(event)

                # Send in-app reminder to the traveller
                try:
                    notification_service.create_notification(
                        db=db,
                        user_id=ci.user_id,
                        title="Safety Check-in Due",
                        message="Your safety check-in is due. Please tap 'I am safe' before grace period expires.",
                        notif_type="safety_check_in_due",
                        data={"session_id": str(ci.session_id), "check_in_id": str(ci.id)},
                    )
                except Exception as ex:
                    logger.warning(f"Could not dispatch check-in due notification: {ex}")

                counts["grace_started"] += 1

            if counts["grace_started"] > 0:
                db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"Error processing grace period transitions: {e}")

        # Step 2: Detect check-ins whose grace period has fully expired -> ESCALATE
        try:
            expired_check_ins = (
                db.query(SafetyCheckIn)
                .join(SafetyModeSession, SafetyCheckIn.session_id == SafetyModeSession.id)
                .filter(
                    SafetyModeSession.status == "active",
                    SafetyCheckIn.status.in_(["pending", "due", "in_grace_period"]),
                    SafetyCheckIn.grace_deadline <= now,
                )
                .with_for_update(skip_locked=True)
                .all()
            )

            for ci in expired_check_ins:
                ci.status = "escalated"
                ci.escalated_at = now

                session = ci.session
                user = ci.user

                traveller_name = user.name if user else "Traveller"

                event = SafetyModeEvent(
                    id=uuid.uuid4(),
                    session_id=ci.session_id,
                    user_id=ci.user_id,
                    event_type="check_in_escalated",
                    details=f"Grace period expired for check-in #{ci.sequence}. Escalation triggered.",
                    created_at=now,
                )
                db.add(event)

                if session.escalation_enabled:
                    # Notify traveller themselves
                    try:
                        notification_service.create_notification(
                            db=db,
                            user_id=ci.user_id,
                            title="Safety Check-in Overdue",
                            message="You have not responded to your scheduled safety check-in. Trusted contacts are being alerted.",
                            notif_type="safety_check_in_missed",
                            data={"session_id": str(ci.session_id), "check_in_id": str(ci.id)},
                        )
                    except Exception as ex:
                        logger.warning(f"Failed to notify traveller of missed checkin: {ex}")

                    # Notify authorized family guardians
                    guardians = (
                        db.query(GuardianRelationship)
                        .filter(
                            GuardianRelationship.traveller_id == ci.user_id,
                            GuardianRelationship.status == "active",
                            GuardianRelationship.can_receive_sos == True,
                        )
                        .all()
                    )

                    standard_message = "Traveller has not responded to the scheduled safety check-in."

                    for rel in guardians:
                        try:
                            notification_service.create_notification(
                                db=db,
                                user_id=rel.guardian_id,
                                title=f"Safety Alert: {traveller_name}",
                                message=standard_message,
                                notif_type="safety_check_in_missed",
                                data={
                                    "session_id": str(ci.session_id),
                                    "check_in_id": str(ci.id),
                                    "traveller_id": str(ci.user_id),
                                    "traveller_name": traveller_name,
                                    "last_lat": session.last_lat,
                                    "last_lng": session.last_lng,
                                    "last_updated_at": session.last_location_updated_at.isoformat() if session.last_location_updated_at else None,
                                },
                            )
                        except Exception as ex:
                            logger.warning(f"Failed to notify guardian {rel.guardian_id}: {ex}")

                counts["escalated"] += 1

            if counts["escalated"] > 0:
                db.commit()
        except Exception as e:
            db.rollback()
            logger.error(f"Error processing check-in escalations: {e}")

        return counts


safety_mode_service = SafetyModeService()
