import uuid
from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.user import User
from app.models.notification import Notification, NotificationPreference
from app.core.config import settings
from app.core.deps import get_current_user, get_db
from app.services.notification_service import notification_service


@pytest.fixture
def client():
    return TestClient(app)


def test_notifications_crud_and_preferences(client, db):
    test_user = User(
        id=uuid.uuid4(),
        name="Notif User",
        email="notif_user@test.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    # 1. Create test notifications directly via service
    notif1, _ = notification_service.create_notification(
        db=db,
        user_id=test_user.id,
        title="Flood Ahead",
        message="Flood 500m ahead",
        notif_type="hazard_ahead",
    )
    notif2, _ = notification_service.create_notification(
        db=db,
        user_id=test_user.id,
        title="Missed Update",
        message="No update notice (NOT an emergency)",
        notif_type="missed_update_notice",
    )

    try:
        # 2. GET /notifications
        list_res = client.get("/notifications")
        assert list_res.status_code == 200
        items = list_res.json()
        assert len(items) == 2
        assert any(n["id"] == str(notif1.id) for n in items)

        # 3. Mark read
        read_res = client.patch(f"/notifications/{notif1.id}/read")
        assert read_res.status_code == 200
        assert read_res.json()["is_read"] is True

        # Check unread filter
        unread_res = client.get("/notifications?unread_only=true")
        assert unread_res.status_code == 200
        unread_items = unread_res.json()
        assert len(unread_items) == 1
        assert unread_items[0]["id"] == str(notif2.id)

        # 4. Mark unread
        unread_patch_res = client.patch(f"/notifications/{notif1.id}/unread")
        assert unread_patch_res.status_code == 200
        assert unread_patch_res.json()["is_read"] is False

        # 5. Mark all read
        mark_all_res = client.post("/notifications/mark-all-read")
        assert mark_all_res.status_code == 200
        assert mark_all_res.json()["marked_read_count"] == 2

        # 6. GET /notifications/preferences
        pref_res = client.get("/notifications/preferences")
        assert pref_res.status_code == 200
        pref_data = pref_res.json()
        assert pref_data["hazard_alerts"] is True
        assert pref_data["push_enabled"] is True

        # 7. PUT /notifications/preferences
        put_pref_res = client.put(
            "/notifications/preferences",
            json={
                "sms_enabled": True,
                "missed_update_alerts": False,
            },
        )
        assert put_pref_res.status_code == 200
        updated_prefs = put_pref_res.json()
        assert updated_prefs["sms_enabled"] is True
        assert updated_prefs["missed_update_alerts"] is False

    finally:
        app.dependency_overrides.clear()
        db.query(Notification).filter(Notification.user_id == test_user.id).delete()
        db.query(NotificationPreference).filter(NotificationPreference.user_id == test_user.id).delete()
        db.delete(test_user)
        db.commit()


def test_push_token_and_missing_firebase_reports_not_configured(client, db):
    test_user = User(
        id=uuid.uuid4(),
        name="Push User",
        email="push_user@test.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    try:
        # 1. Ensure Firebase keys are unset
        with patch.object(settings, "FIREBASE_CREDENTIALS_PATH", ""):
            with patch.object(settings, "FIREBASE_PROJECT_ID", ""):
                # 2. Register push token
                token_res = client.post(
                    "/notifications/push-token",
                    json={"push_token": "sample-fcm-device-token-12345"},
                )
                assert token_res.status_code == 200
                data = token_res.json()
                assert data["status"] == "success"
                assert data["push_token_saved"] is True
                assert data["fcm_service"] == "not configured"

                # Check user record in DB
                db.refresh(test_user)
                assert test_user.push_token == "sample-fcm-device-token-12345"

                # 3. Notification service stores notification even when FCM is not configured
                notif, push_status = notification_service.create_notification(
                    db=db,
                    user_id=test_user.id,
                    title="Test Alert",
                    message="Testing local persistence when FCM is absent",
                )
                assert push_status == "not configured"
                assert notif.id is not None

                stored = db.query(Notification).filter(Notification.id == notif.id).first()
                assert stored is not None
                assert stored.title == "Test Alert"

    finally:
        app.dependency_overrides.clear()
        db.query(Notification).filter(Notification.user_id == test_user.id).delete()
        db.delete(test_user)
        db.commit()
