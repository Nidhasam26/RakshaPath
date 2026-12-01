import uuid
from datetime import datetime
from sqlalchemy import Column, String, Float, Text, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db.session import Base, utcnow


class PoliceIncident(Base):
    __tablename__ = "police_incidents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sos_id = Column(UUID(as_uuid=True), ForeignKey("sos_alerts.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="SET NULL"), nullable=True, index=True)
    incident_number = Column(String(64), unique=True, nullable=False)
    incident_type = Column(String(64), default="sos", nullable=False)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    severity = Column(String(32), default="critical", nullable=False, index=True)
    status = Column(String(32), default="new", nullable=False, index=True)
    description = Column(Text, nullable=True)
    simulated = Column(Boolean, default=True, nullable=False)
    dispatched_unit = Column(String(128), nullable=True)
    dispatched_at = Column(DateTime, nullable=True)
    assigned_officer = Column(String(128), nullable=True)
    assigned_at = Column(DateTime, nullable=True)
    acknowledged_at = Column(DateTime, nullable=True)
    acknowledged_by = Column(String(128), nullable=True)
    investigation_notes = Column(Text, nullable=True)
    investigated_at = Column(DateTime, nullable=True)
    resolution_notes = Column(Text, nullable=True)
    resolved_by = Column(String(128), nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    reopened_at = Column(DateTime, nullable=True)
    reopened_by = Column(String(128), nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("severity IN ('low', 'medium', 'high', 'critical')", name="check_police_severity"),
        CheckConstraint(
            "status IN ('new', 'open', 'acknowledged', 'in_progress', 'under_investigation', 'dispatched', 'resolved', 'reopened')",
            name="check_police_status"
        ),
    )

    sos_alert = relationship("SOSAlert", back_populates="police_incidents")
    user = relationship("User")
    trip = relationship("Trip")
    events = relationship("PoliceIncidentEvent", back_populates="incident", order_by="PoliceIncidentEvent.created_at.asc()", cascade="all, delete-orphan")


class PoliceIncidentEvent(Base):
    __tablename__ = "police_incident_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    incident_id = Column(UUID(as_uuid=True), ForeignKey("police_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(64), nullable=False)  # 'sos_triggered', 'alert_received', 'acknowledged', 'assigned', 'investigation_started', 'note_added', 'resolved', 'reopened'
    actor_name = Column(String(128), nullable=True)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)

    incident = relationship("PoliceIncident", back_populates="events")
