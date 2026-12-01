import json
import uuid
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Dict, Any
import requests
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import redact_secrets
from app.models.sos import SOSAlert, SOSRetryQueue
from app.models.user import User, Contact
from app.models.trip import Trip
from app.models.police import PoliceIncident
from app.models.notification import Notification
from app.schemas.sos import SOSCreate, SOSResponse
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


class SOSService:
    """Core domain service for emergency SOS orchestration, Twilio SMS alerts, and police incident creation."""

    def is_twilio_configured(self) -> bool:
        """Checks if Twilio credentials and phone number are properly configured."""
        sid = (settings.TWILIO_ACCOUNT_SID or "").strip()
        token = (settings.TWILIO_AUTH_TOKEN or "").strip()
        phone = (settings.TWILIO_PHONE_NUMBER or "").strip()
        return bool(sid and token and phone and not sid.startswith("your_"))

    def create_sos(self, db: Session, user: User, sos_in: SOSCreate) -> SOSAlert:
        """
        Creates an emergency SOS alert:
        1. Resolves coordinates from input, or fallback to active trip's last known location.
        2. Links to the user's active trip if one exists.
        3. Creates a linked PoliceIncident.
        4. Dispatches SMS to user's emergency contacts via Twilio if configured; otherwise queues honestly.
        5. Logs failures into SOSRetryQueue.
        """
        now_utc = datetime.now(timezone.utc)

        # 0. Check idempotency key to prevent duplicate SOS submissions
        if sos_in.idempotency_key:
            existing_sos = (
                db.query(SOSAlert)
                .filter(
                    SOSAlert.user_id == user.id,
                    SOSAlert.idempotency_key == sos_in.idempotency_key,
                )
                .first()
            )
            if existing_sos:
                logger.info(f"Idempotent SOS request matched: returning existing alert {existing_sos.id}")
                return existing_sos

        # 1. Check for active trip
        active_trip = (
            db.query(Trip)
            .filter(Trip.user_id == user.id, Trip.status == "active")
            .order_by(Trip.started_at.desc())
            .first()
        )

        lat = sos_in.lat
        lng = sos_in.lng
        location_source = "gps"
        location_available = True

        if lat is None or lng is None:
            if active_trip and active_trip.last_lat is not None and active_trip.last_lng is not None:
                lat = active_trip.last_lat
                lng = active_trip.last_lng
                location_source = "active_trip"
                location_available = True
            else:
                # Never invent city GPS coordinates when browser/device location is denied or unavailable.
                # Store 0.0 sentinel in NOT NULL float columns and explicitly tag location as unavailable.
                lat = 0.0
                lng = 0.0
                location_source = "unavailable"
                location_available = False

        base_note = (sos_in.note or "").strip()
        if not location_available and "[Location unavailable]" not in base_note:
            resolved_note = f"[Location unavailable] {base_note}".strip()
        elif sos_in.accuracy_m is not None and f"±{round(sos_in.accuracy_m)}m" not in base_note:
            resolved_note = f"{base_note} [Accuracy: ±{round(sos_in.accuracy_m)}m]".strip()
        else:
            resolved_note = base_note or None

        # 2. Create SOS Alert with initial status "prepared"
        channel_val = "sms" if (sos_in.channel or "").lower() == "sms" else "online"
        sos = SOSAlert(
            id=uuid.uuid4(),
            user_id=user.id,
            trip_id=active_trip.id if active_trip else None,
            lat=lat,
            lng=lng,
            channel=channel_val,
            status="prepared",
            note=resolved_note,
            idempotency_key=sos_in.idempotency_key,
            created_at=now_utc,
            contacts_notified_count=0,
        )
        db.add(sos)
        db.flush()

        # 3. Create Police Incident (do not expose private login email; use phone if registered)
        incident_number = f"POL-SOS-{now_utc.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        contact_ident = user.phone if user.phone else "Phone not provided"
        location_summary = (
            f"({lat:.5f}, {lng:.5f})"
            + (f" ±{round(sos_in.accuracy_m)}m" if sos_in.accuracy_m is not None and location_source == "gps" else "")
            + (" [from active trip]" if location_source == "active_trip" else "")
            if location_available
            else "Unavailable (GPS permission denied or unavailable)"
        )
        desc = (
            f"EMERGENCY SOS: User {user.name} ({contact_ident}) triggered panic distress alert. "
            f"Location: {location_summary}. Note: {base_note or 'None'}"
        )
        incident = PoliceIncident(
            id=uuid.uuid4(),
            sos_id=sos.id,
            user_id=user.id,
            trip_id=active_trip.id if active_trip else None,
            incident_number=incident_number,
            lat=lat,
            lng=lng,
            severity="critical",
            status="new",
            description=desc,
            simulated=True,
            created_at=now_utc,
            updated_at=now_utc,
        )
        db.add(incident)
        db.flush()

        from app.models.police import PoliceIncidentEvent
        init_event = PoliceIncidentEvent(
            id=uuid.uuid4(),
            incident_id=incident.id,
            event_type="sos_triggered",
            actor_name=user.name,
            details=f"SOS panic distress alert triggered. Location: {location_summary}",
            created_at=now_utc,
        )
        db.add(init_event)

        # Notify police, user, and family channels in real time
        incident_event_data = {
            "id": str(incident.id),
            "sos_id": str(sos.id),
            "incident_number": incident.incident_number,
            "lat": incident.lat,
            "lng": incident.lng,
            "location_available": location_available,
            "severity": incident.severity,
            "status": incident.status,
            "description": incident.description,
            "simulated": incident.simulated,
            "created_at": incident.created_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_created", data=incident_event_data)
        ws_manager.broadcast_sync(
            channel="user",
            target_id=user.id,
            event="sos_created",
            data={"sos_id": str(sos.id), "status": sos.status, "lat": lat, "lng": lng, "location_available": location_available},
        )
        if active_trip:
            ws_manager.broadcast_sync(
                channel="trip",
                target_id=active_trip.id,
                event="sos_alert",
                data={"sos_id": str(sos.id), "trip_id": str(active_trip.id), "lat": lat, "lng": lng, "location_available": location_available, "note": base_note or None},
            )

        # 4. Notify user's emergency contacts
        contacts = db.query(Contact).filter(Contact.user_id == user.id).all()
        location_line = (
            f"Last known location: https://maps.google.com/?q={lat},{lng}"
            if location_available
            else "Last known location: Unavailable (GPS coordinates were not available)"
        )
        sos_message = (
            f"EMERGENCY ALERT: {user.name} has triggered an SOS alert on RakshaPath!\n"
            f"{location_line}\n"
            f"Time: {now_utc.strftime('%Y-%m-%d %H:%M:%S UTC')}\n"
            f"Note: {base_note or 'No message provided'}"
        )

        if not self.is_twilio_configured():
            # Twilio keys missing: status stays 'queued' or 'failed' with honest reason. Never fake success!
            sos.status = "queued"
            sos.failure_reason = "Twilio is not configured; SMS dispatch queued"
            logger.warning(f"SOS alert {sos.id} created but Twilio is not configured. Queuing alerts.")

            for c in contacts:
                retry_item = SOSRetryQueue(
                    id=uuid.uuid4(),
                    sos_id=sos.id,
                    contact_id=c.id,
                    phone=c.phone,
                    message=sos_message,
                    retry_count=0,
                    max_retries=3,
                    status="queued",
                    last_error="Twilio is not configured",
                    next_retry_at=now_utc + timedelta(minutes=5),
                    created_at=now_utc,
                    updated_at=now_utc,
                )
                db.add(retry_item)
        else:
            # Twilio keys configured: attempt real SMS dispatch
            sent_count = 0
            primary_sid = None
            last_err = None

            for c in contacts:
                try:
                    sid = self._send_twilio_sms(to_phone=c.phone, body=sos_message)
                    sent_count += 1
                    if not primary_sid:
                        primary_sid = sid
                except Exception as sms_err:
                    err_msg = redact_secrets(str(sms_err))
                    last_err = err_msg
                    logger.error(f"Failed to send Twilio SMS to {c.phone}: {err_msg}")
                    retry_item = SOSRetryQueue(
                        id=uuid.uuid4(),
                        sos_id=sos.id,
                        contact_id=c.id,
                        phone=c.phone,
                        message=sos_message,
                        retry_count=1,
                        max_retries=3,
                        status="queued",
                        last_error=err_msg,
                        next_retry_at=now_utc + timedelta(minutes=2),
                        created_at=now_utc,
                        updated_at=now_utc,
                    )
                    db.add(retry_item)

            sos.contacts_notified_count = sent_count
            if sent_count > 0:
                sos.status = "sent"
                sos.twilio_message_sid = primary_sid
            elif contacts:
                sos.status = "failed"
                sos.failure_reason = f"SMS delivery failed for all contacts: {last_err}"
            else:
                # No contacts registered
                sos.status = "sent"
                sos.failure_reason = "No emergency contacts registered for user"

        # 5. Persist in-app Notification record in PostgreSQL for audit & user alert center
        notif_data = {
            "severity": "Critical",
            "sos_id": str(sos.id),
            "police_incident_id": str(incident.id),
            "police_incident_number": incident.incident_number,
            "status": sos.status,
            "contacts_total": len(contacts),
            "contacts_notified_count": sos.contacts_notified_count,
            "location_available": location_available,
            "location_source": location_source,
        }
        notif_msg = (
            f"SOS alert recorded ({incident.incident_number}). "
            + (
                f"SMS sent to {sos.contacts_notified_count} emergency contact(s)."
                if sos.status == "sent" and sos.contacts_notified_count > 0
                else f"SMS queued for {len(contacts)} contact(s) ({sos.failure_reason})."
                if len(contacts) > 0
                else "No emergency contacts configured on your account; Police console notified."
            )
        )
        notif = Notification(
            id=uuid.uuid4(),
            user_id=user.id,
            trip_id=sos.trip_id,
            title="Emergency SOS Recorded",
            message=notif_msg,
            type="sos",
            data=json.dumps(notif_data),
            is_read=False,
            created_at=now_utc,
        )
        db.add(notif)

        db.commit()
        db.refresh(sos)

        ws_manager.broadcast_sync(
            channel="user",
            target_id=user.id,
            event="notification_created",
            data={
                "id": str(notif.id),
                "title": notif.title,
                "message": notif.message,
                "type": notif.type,
                "trip_id": str(sos.trip_id) if sos.trip_id else None,
                "is_read": notif.is_read,
                "created_at": notif.created_at.isoformat(),
            },
        )
        return sos

    def _send_twilio_sms(self, to_phone: str, body: str) -> str:
        """Sends an SMS using Twilio REST API directly."""
        account_sid = settings.TWILIO_ACCOUNT_SID
        auth_token = settings.TWILIO_AUTH_TOKEN
        from_phone = settings.TWILIO_PHONE_NUMBER

        url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"
        data = {
            "From": from_phone,
            "To": to_phone,
            "Body": body,
        }

        resp = requests.post(url, data=data, auth=(account_sid, auth_token), timeout=10)
        resp.raise_for_status()
        resp_data = resp.json()
        return resp_data.get("sid", "mock_sid")

    def cancel_sos(self, db: Session, sos_id: uuid.UUID, user_id: uuid.UUID, reason: Optional[str] = None) -> SOSAlert:
        """Cancels an active SOS alert."""
        sos = db.query(SOSAlert).filter(SOSAlert.id == sos_id, SOSAlert.user_id == user_id).first()
        if not sos:
            raise ValueError("SOS alert not found or does not belong to user.")

        now_utc = datetime.now(timezone.utc)
        sos.status = "cancelled"
        sos.cancelled_at = now_utc
        if reason:
            sos.note = f"{sos.note or ''} [Cancelled: {reason}]".strip()

        # Update linked police incidents and pending retry queue records
        linked_incidents = db.query(PoliceIncident).filter(PoliceIncident.sos_id == sos.id).all()
        for inc in linked_incidents:
            inc.status = "resolved"
            inc.resolved_at = now_utc
            inc.updated_at = now_utc
            inc.description = f"{inc.description or ''} (Cancelled by user)".strip()

        db.query(SOSRetryQueue).filter(
            SOSRetryQueue.sos_id == sos.id,
            SOSRetryQueue.status == "queued",
        ).update(
            {
                SOSRetryQueue.status: "cancelled",
                SOSRetryQueue.updated_at: now_utc,
            },
            synchronize_session=False,
        )

        db.commit()
        db.refresh(sos)

        # Broadcast cancellation in real-time to Police, User, and Family channels
        cancel_data = {
            "sos_id": str(sos.id),
            "status": "cancelled",
            "cancelled_at": now_utc.isoformat(),
            "reason": reason,
        }
        for inc in linked_incidents:
            ws_manager.broadcast_sync(
                channel="police",
                target_id=None,
                event="incident_updated",
                data={
                    "id": str(inc.id),
                    "sos_id": str(sos.id),
                    "incident_number": inc.incident_number,
                    "status": "resolved",
                    "cancelled": True,
                },
            )
        ws_manager.broadcast_sync(channel="user", target_id=user_id, event="sos_status_changed", data=cancel_data)
        if sos.trip_id:
            ws_manager.broadcast_sync(channel="trip", target_id=sos.trip_id, event="sos_cancelled", data=cancel_data)

        return sos

    def retry_sos(self, db: Session, sos_id: uuid.UUID, user_id: uuid.UUID) -> SOSAlert:
        """Retries pending contact SMS notifications for an existing SOS alert owned by user_id."""
        sos = db.query(SOSAlert).filter(SOSAlert.id == sos_id, SOSAlert.user_id == user_id).first()
        if not sos:
            raise ValueError("SOS alert not found or does not belong to user.")

        if sos.status == "cancelled":
            raise ValueError("Cannot retry a cancelled SOS alert.")

        now_utc = datetime.now(timezone.utc)
        pending_items = (
            db.query(SOSRetryQueue)
            .filter(SOSRetryQueue.sos_id == sos.id, SOSRetryQueue.status.in_(["queued", "failed"]))
            .all()
        )

        if not pending_items:
            return sos

        if not self.is_twilio_configured():
            for item in pending_items:
                item.retry_count = (item.retry_count or 0) + 1
                item.last_error = "Twilio is not configured"
                item.next_retry_at = now_utc + timedelta(minutes=5)
                item.updated_at = now_utc
                if item.retry_count >= item.max_retries:
                    item.status = "queued"
            sos.status = "queued"
            sos.failure_reason = "Twilio is not configured; SMS dispatch remains queued"
            db.commit()
            db.refresh(sos)
            return sos

        sent_count = sos.contacts_notified_count or 0
        primary_sid = sos.twilio_message_sid
        last_err = None

        for item in pending_items:
            if (item.retry_count or 0) >= item.max_retries:
                item.status = "failed"
                continue
            try:
                sid = self._send_twilio_sms(to_phone=item.phone, body=item.message)
                item.status = "sent"
                item.updated_at = now_utc
                sent_count += 1
                if not primary_sid:
                    primary_sid = sid
            except Exception as sms_err:
                err_msg = redact_secrets(str(sms_err))
                last_err = err_msg
                item.retry_count = (item.retry_count or 0) + 1
                item.last_error = err_msg
                item.updated_at = now_utc
                item.next_retry_at = now_utc + timedelta(minutes=2)
                if item.retry_count >= item.max_retries:
                    item.status = "failed"

        sos.contacts_notified_count = sent_count
        if sent_count > 0:
            sos.status = "sent"
            sos.twilio_message_sid = primary_sid
            sos.failure_reason = None
        elif last_err:
            sos.status = "failed"
            sos.failure_reason = f"SMS retry failed: {last_err}"

        db.commit()
        db.refresh(sos)
        return sos

    def get_user_sos_history(self, db: Session, user_id: uuid.UUID) -> List[SOSAlert]:
        """Returns history of SOS alerts for the user."""
        return db.query(SOSAlert).filter(SOSAlert.user_id == user_id).order_by(SOSAlert.created_at.desc()).all()

    def get_sos_detail(self, db: Session, sos_id: uuid.UUID, user_id: Optional[uuid.UUID] = None) -> Optional[SOSAlert]:
        """Returns detail of a single SOS alert."""
        query = db.query(SOSAlert).filter(SOSAlert.id == sos_id)
        if user_id:
            query = query.filter(SOSAlert.user_id == user_id)
        return query.first()

    def handle_twilio_callback(self, db: Session, message_sid: str, message_status: str) -> bool:
        """
        Processes Twilio delivery status callback.
        Honest status progression:
        'delivered' -> 'delivery_confirmed'
        'failed' / 'undelivered' -> 'failed'
        'sent' -> 'sent'
        """
        sos = db.query(SOSAlert).filter(SOSAlert.twilio_message_sid == message_sid).first()
        if not sos:
            logger.warning(f"Twilio callback received for unknown MessageSid: {message_sid}")
            return False

        status_lower = message_status.lower()
        if status_lower in ("delivered", "delivery_confirmed"):
            sos.status = "delivery_confirmed"
        elif status_lower in ("failed", "undelivered"):
            sos.status = "failed"
            sos.failure_reason = f"Twilio reported delivery failure: {message_status}"
        elif status_lower == "sent":
            if sos.status in ("prepared", "queued"):
                sos.status = "sent"

        db.commit()
        db.refresh(sos)
        return True


sos_service = SOSService()
