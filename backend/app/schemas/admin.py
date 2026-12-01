import uuid
from datetime import datetime
from typing import Any, Dict, Optional
from pydantic import BaseModel, Field, ConfigDict, model_validator


class PoliceAccountCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=255, description="Full officer name")
    email: str = Field(..., max_length=255, description="Official department email")
    phone: Optional[str] = Field(None, max_length=32, description="Department contact phone")
    password: str = Field(..., min_length=8, max_length=128, description="Secure initial password (min 8 chars)")
    role: str = Field("police", description="Role: 'police' or 'operator'")
    badge_number: Optional[str] = Field(None, max_length=64, description="Unique officer badge or operator ID")
    station: Optional[str] = Field(None, max_length=128, description="Police station or dispatch center")

    @model_validator(mode="after")
    def validate_role_and_fields(self):
        self.name = self.name.strip()
        self.email = self.email.strip().lower()
        if "@" not in self.email or "." not in self.email:
            raise ValueError("Valid official email address is required.")
        if self.phone:
            self.phone = self.phone.strip()
        if self.badge_number:
            self.badge_number = self.badge_number.strip().upper()
        if self.station:
            self.station = self.station.strip()
        norm_role = self.role.strip().lower()
        if norm_role not in ("police", "operator"):
            raise ValueError("Role must be either 'police' or 'operator'.")
        if norm_role == "police" and not self.badge_number:
            raise ValueError("Badge number is required when provisioning a police officer account.")
        self.role = norm_role
        return self


class AccountStatusUpdate(BaseModel):
    is_active: bool
    reason: Optional[str] = Field(None, max_length=255)


class AdminUserResponse(BaseModel):
    id: uuid.UUID
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    role: str
    is_active: bool
    badge_number: Optional[str] = None
    station: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AccountAuditLogResponse(BaseModel):
    id: uuid.UUID
    actor_user_id: Optional[uuid.UUID] = None
    actor_name: Optional[str] = None
    actor_email: Optional[str] = None
    target_user_id: Optional[uuid.UUID] = None
    target_name: Optional[str] = None
    target_email: Optional[str] = None
    action: str
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
