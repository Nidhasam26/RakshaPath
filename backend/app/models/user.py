import uuid
from datetime import datetime
from sqlalchemy import Column, String, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
import sqlalchemy.orm as orm

from app.db.session import Base, utcnow


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    email = Column(String(255), unique=True, nullable=True, index=True)
    phone = Column(String(32), unique=True, nullable=True, index=True)
    password_hash = Column(String(255), nullable=False, default="")
    role = Column(String(64), nullable=False, default="user")
    is_active = Column(Boolean, default=True, nullable=False)
    badge_number = Column(String(64), unique=True, nullable=True, index=True)
    station = Column(String(128), nullable=True)
    push_token = Column(String(512), nullable=True)
    reset_token = Column(String(255), nullable=True, index=True)
    reset_token_expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    contacts = orm.relationship("Contact", back_populates="user", cascade="all, delete-orphan")
    trips = orm.relationship("Trip", back_populates="user", cascade="all, delete-orphan")
    sos_alerts = orm.relationship("SOSAlert", back_populates="user", cascade="all, delete-orphan")


class Contact(Base):
    __tablename__ = "contacts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    phone = Column(String(32), nullable=False)
    type = Column(String(32), nullable=False)
    relationship = Column(String(64), nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("type IN ('family', 'police')", name="check_contact_type"),
    )

    user = orm.relationship("User", back_populates="contacts")
