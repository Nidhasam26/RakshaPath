import uuid
from datetime import datetime
from typing import Optional, Any
from pydantic import BaseModel, Field, ConfigDict


class NotificationResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    trip_id: Optional[uuid.UUID] = None
    title: str
    message: str
    type: str
    data: Optional[Any] = None
    is_read: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationPreferenceResponse(BaseModel):
    hazard_alerts: bool
    route_deviation_alerts: bool
    missed_update_alerts: bool
    push_enabled: bool
    sms_enabled: bool
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationPreferenceUpdate(BaseModel):
    hazard_alerts: Optional[bool] = None
    route_deviation_alerts: Optional[bool] = None
    missed_update_alerts: Optional[bool] = None
    push_enabled: Optional[bool] = None
    sms_enabled: Optional[bool] = None


class PushTokenUpdate(BaseModel):
    push_token: str = Field(..., min_length=1, max_length=512, description="FCM device token")
