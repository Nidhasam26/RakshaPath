import uuid
from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_db, get_current_user
from app.models.user import User
from app.schemas.notification import (
    NotificationResponse,
    NotificationPreferenceResponse,
    NotificationPreferenceUpdate,
    PushTokenUpdate,
)
from app.services.notification_service import notification_service

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("", response_model=List[NotificationResponse], status_code=status.HTTP_200_OK)
def get_user_notifications(
    unread_only: bool = Query(False, description="Filter for unread notifications only"),
    limit: int = Query(50, ge=1, le=100, description="Max notifications to fetch"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieve in-app notifications for the authenticated user."""
    notifs = notification_service.get_user_notifications(
        db=db,
        user_id=current_user.id,
        unread_only=unread_only,
        limit=limit,
    )
    return notifs


@router.patch("/{notification_id}/read", response_model=NotificationResponse, status_code=status.HTTP_200_OK)
def mark_notification_read(
    notification_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a notification as read."""
    notif = notification_service.set_read_status(
        db=db,
        user_id=current_user.id,
        notification_id=notification_id,
        is_read=True,
    )
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    return notif


@router.patch("/{notification_id}/unread", response_model=NotificationResponse, status_code=status.HTTP_200_OK)
def mark_notification_unread(
    notification_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a notification as unread."""
    notif = notification_service.set_read_status(
        db=db,
        user_id=current_user.id,
        notification_id=notification_id,
        is_read=False,
    )
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    return notif


@router.post("/mark-all-read", status_code=status.HTTP_200_OK)
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark all notifications read for the current user."""
    updated = notification_service.mark_all_read(db=db, user_id=current_user.id)
    return {"status": "success", "marked_read_count": updated}


@router.get("/preferences", response_model=NotificationPreferenceResponse, status_code=status.HTTP_200_OK)
def get_notification_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieve notification preferences for the authenticated user."""
    return notification_service.get_or_create_preferences(db=db, user_id=current_user.id)


@router.put("/preferences", response_model=NotificationPreferenceResponse, status_code=status.HTTP_200_OK)
def update_notification_preferences(
    pref_in: NotificationPreferenceUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update notification preferences for the authenticated user."""
    prefs = notification_service.get_or_create_preferences(db=db, user_id=current_user.id)
    if pref_in.hazard_alerts is not None:
        prefs.hazard_alerts = pref_in.hazard_alerts
    if pref_in.route_deviation_alerts is not None:
        prefs.route_deviation_alerts = pref_in.route_deviation_alerts
    if pref_in.missed_update_alerts is not None:
        prefs.missed_update_alerts = pref_in.missed_update_alerts
    if pref_in.push_enabled is not None:
        prefs.push_enabled = pref_in.push_enabled
    if pref_in.sms_enabled is not None:
        prefs.sms_enabled = pref_in.sms_enabled

    prefs.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(prefs)
    return prefs


@router.post("/push-token", status_code=status.HTTP_200_OK)
def save_push_token(
    payload: PushTokenUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Save device push token (FCM) for the authenticated user.
    If Firebase credentials are not configured on the server, reports push status as 'not configured'.
    """
    current_user.push_token = payload.push_token.strip()
    db.commit()

    fcm_status = "configured" if notification_service.is_fcm_configured() else "not configured"
    return {
        "status": "success",
        "push_token_saved": True,
        "fcm_service": fcm_status,
        "message": "Push token registered successfully.",
    }
