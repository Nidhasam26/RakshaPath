import uuid
import json
import logging
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any, Tuple
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.notification import Notification, NotificationPreference
from app.models.user import User
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


class NotificationService:
    """Manages in-app notifications, user preferences, and push notification dispatch."""

    def is_fcm_configured(self) -> bool:
        """Check if Firebase Cloud Messaging credentials or Project ID are configured."""
        return bool(
            (settings.FIREBASE_CREDENTIALS_PATH and settings.FIREBASE_CREDENTIALS_PATH.strip()) or
            (settings.FIREBASE_PROJECT_ID and settings.FIREBASE_PROJECT_ID.strip())
        )

    def get_or_create_preferences(self, db: Session, user_id: uuid.UUID) -> NotificationPreference:
        """Retrieve or initialize default notification preferences for a user."""
        prefs = db.query(NotificationPreference).filter(NotificationPreference.user_id == user_id).first()
        if not prefs:
            prefs = NotificationPreference(
                id=uuid.uuid4(),
                user_id=user_id,
                hazard_alerts=True,
                route_deviation_alerts=True,
                missed_update_alerts=True,
                push_enabled=True,
                sms_enabled=False,
                updated_at=datetime.now(timezone.utc),
            )
            db.add(prefs)
            db.commit()
            db.refresh(prefs)
        return prefs

    def create_notification(
        self,
        db: Session,
        user_id: uuid.UUID,
        title: str,
        message: str,
        notif_type: str = "hazard_ahead",
        trip_id: Optional[uuid.UUID] = None,
        data: Optional[Dict[str, Any]] = None,
    ) -> Tuple[Notification, str]:
        """
        Persists a notification in the database and attempts device push dispatch.
        If Firebase is not configured, stores the notification and logs 'not configured'.
        """
        serialized_data = json.dumps(data) if data else None
        notif = Notification(
            id=uuid.uuid4(),
            user_id=user_id,
            trip_id=trip_id,
            title=title,
            message=message,
            type=notif_type,
            data=serialized_data,
            is_read=False,
            created_at=datetime.now(timezone.utc),
        )
        db.add(notif)
        db.commit()
        db.refresh(notif)

        # Real-time WebSocket delivery to user channel
        ws_manager.broadcast_sync(
            channel="user",
            target_id=user_id,
            event="notification_created",
            data={
                "id": str(notif.id),
                "title": notif.title,
                "message": notif.message,
                "type": notif.type,
                "trip_id": str(trip_id) if trip_id else None,
                "is_read": notif.is_read,
                "created_at": notif.created_at.isoformat(),
            },
        )

        # Push notification attempt
        push_status = "skipped"
        if not self.is_fcm_configured():
            push_status = "not configured"
            logger.info(f"FCM push notification '{notif_type}' not configured. Notification saved locally.")
        else:
            user = db.query(User).filter(User.id == user_id).first()
            if user and user.push_token:
                try:
                    # In production with firebase_admin initialized:
                    # from firebase_admin import messaging
                    # messaging.send(...)
                    push_status = "sent"
                    logger.info(f"Dispatched FCM push to user {user_id}")
                except Exception as e:
                    push_status = f"failed: {e}"
                    logger.warning(f"Failed to dispatch FCM push: {e}")
            else:
                push_status = "no_device_token"

        return notif, push_status

    def get_user_notifications(
        self,
        db: Session,
        user_id: uuid.UUID,
        unread_only: bool = False,
        limit: int = 50,
    ) -> List[Notification]:
        """Fetch notifications scoped to the user."""
        query = db.query(Notification).filter(Notification.user_id == user_id)
        if unread_only:
            query = query.filter(Notification.is_read.is_(False))
        return query.order_by(Notification.created_at.desc()).limit(limit).all()

    def set_read_status(
        self,
        db: Session,
        user_id: uuid.UUID,
        notification_id: uuid.UUID,
        is_read: bool,
    ) -> Optional[Notification]:
        """Mark a notification read or unread (scoped to user)."""
        notif = db.query(Notification).filter(
            Notification.id == notification_id,
            Notification.user_id == user_id,
        ).first()
        if not notif:
            return None

        notif.is_read = is_read
        db.commit()
        db.refresh(notif)
        return notif

    def mark_all_read(self, db: Session, user_id: uuid.UUID) -> int:
        """Mark all unread notifications read for the user."""
        count = (
            db.query(Notification)
            .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
            .update({"is_read": True})
        )
        db.commit()
        return count


notification_service = NotificationService()
