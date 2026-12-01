import uuid
from datetime import datetime
from sqlalchemy import Column, String, Integer, Float, Text, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db.session import Base, utcnow


class SafetyModeSession(Base):
    __tablename__ = "safety_mode_sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(32), default="active", nullable=False, index=True)  # 'active', 'stopping', 'completed'
    check_in_interval_minutes = Column(Integer, default=15, nullable=False)
    grace_period_minutes = Column(Integer, default=5, nullable=False)
    escalation_enabled = Column(Boolean, default=True, nullable=False)
    escalation_contacts_json = Column(Text, nullable=True)  # JSON list of contact IDs or phone numbers
    share_live_location = Column(Boolean, default=False, nullable=False)
    live_share_id = Column(UUID(as_uuid=True), ForeignKey("live_location_shares.id", ondelete="SET NULL"), nullable=True)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="SET NULL"), nullable=True, index=True)

    # Last reported telemetry during this safety session
    last_lat = Column(Float, nullable=True)
    last_lng = Column(Float, nullable=True)
    last_accuracy_m = Column(Float, nullable=True)
    last_speed_mps = Column(Float, nullable=True)
    last_location_updated_at = Column(DateTime, nullable=True)

    started_at = Column(DateTime, default=utcnow, nullable=False)
    ended_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("status IN ('active', 'stopping', 'completed')", name="check_safety_session_status"),
        CheckConstraint("check_in_interval_minutes >= 1", name="check_safety_interval_positive"),
        CheckConstraint("grace_period_minutes >= 1", name="check_safety_grace_positive"),
    )

    user = relationship("User", foreign_keys=[user_id])
    trip = relationship("Trip", foreign_keys=[trip_id])
    live_share = relationship("LiveLocationShare", foreign_keys=[live_share_id])
    check_ins = relationship(
        "SafetyCheckIn",
        back_populates="session",
        order_by="SafetyCheckIn.sequence.asc()",
        cascade="all, delete-orphan",
    )
    events = relationship(
        "SafetyModeEvent",
        back_populates="session",
        order_by="SafetyModeEvent.created_at.asc()",
        cascade="all, delete-orphan",
    )


class SafetyCheckIn(Base):
    __tablename__ = "safety_check_ins"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("safety_mode_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    sequence = Column(Integer, default=1, nullable=False)
    interval_minutes = Column(Integer, nullable=False)
    grace_minutes = Column(Integer, nullable=False)
    deadline = Column(DateTime, nullable=False, index=True)
    grace_deadline = Column(DateTime, nullable=False, index=True)
    status = Column(String(32), default="pending", nullable=False, index=True)
    # 'pending', 'due', 'in_grace_period', 'confirmed', 'missed', 'escalated', 'cancelled'
    confirmed_at = Column(DateTime, nullable=True)
    escalated_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'due', 'in_grace_period', 'confirmed', 'missed', 'escalated', 'cancelled')",
            name="check_check_in_status",
        ),
    )

    session = relationship("SafetyModeSession", back_populates="check_ins")
    user = relationship("User", foreign_keys=[user_id])


class SafetyModeEvent(Base):
    __tablename__ = "safety_mode_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("safety_mode_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(64), nullable=False, index=True)
    # 'activated', 'check_in_scheduled', 'check_in_due', 'grace_period_started', 'check_in_confirmed', 'check_in_escalated', 'location_updated', 'stopped', 'expired'
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)

    session = relationship("SafetyModeSession", back_populates="events")
    user = relationship("User", foreign_keys=[user_id])
