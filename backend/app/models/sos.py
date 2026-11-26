import uuid
from datetime import datetime
from sqlalchemy import Column, String, Float, Text, DateTime, Boolean, Integer, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db.session import Base


class SOSAlert(Base):
    __tablename__ = "sos_alerts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="SET NULL"), nullable=True, index=True)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    channel = Column(String(32), default="online", nullable=False)
    # Honest statuses: prepared, queued, sent, delivery_confirmed, failed, cancelled (plus legacy: new, acknowledged, closed)
    status = Column(String(32), default="prepared", nullable=False, index=True)
    acknowledged_by = Column(String(255), nullable=True)
    closed_at = Column(DateTime, nullable=True)
    cancelled_at = Column(DateTime, nullable=True)
    note = Column(Text, nullable=True)
    failure_reason = Column(String(255), nullable=True)
    twilio_message_sid = Column(String(64), nullable=True, index=True)
    contacts_notified_count = Column(Integer, default=0, nullable=False)
    idempotency_key = Column(String(64), nullable=True, index=True)

    __table_args__ = (
        CheckConstraint("channel IN ('online', 'sms')", name="check_sos_channel"),
        CheckConstraint(
            "status IN ('prepared', 'queued', 'sent', 'delivery_confirmed', 'failed', 'cancelled', 'new', 'acknowledged', 'closed')",
            name="check_sos_status",
        ),
    )

    user = relationship("User", back_populates="sos_alerts")
    trip = relationship("Trip", back_populates="sos_alerts")
    police_incidents = relationship("PoliceIncident", back_populates="sos_alert")
    retries = relationship("SOSRetryQueue", back_populates="sos_alert", cascade="all, delete-orphan")


class SOSRetryQueue(Base):
    __tablename__ = "sos_retry_queue"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sos_id = Column(UUID(as_uuid=True), ForeignKey("sos_alerts.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(UUID(as_uuid=True), ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True)
    phone = Column(String(32), nullable=False)
    message = Column(Text, nullable=False)
    retry_count = Column(Integer, default=0, nullable=False)
    max_retries = Column(Integer, default=3, nullable=False)
    status = Column(String(32), default="queued", nullable=False)
    last_error = Column(Text, nullable=True)
    next_retry_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    sos_alert = relationship("SOSAlert", back_populates="retries")
    contact = relationship("Contact")


class NotificationSent(Base):
    __tablename__ = "notifications_sent"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    hazard_id = Column(String(128), ForeignKey("hazards.id", ondelete="CASCADE"), nullable=False, index=True)
    channel = Column(String(32), default="push", nullable=False)
    sent_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    delivered = Column(Boolean, default=False, nullable=False)

    trip = relationship("Trip", back_populates="notifications")
    hazard = relationship("Hazard")
