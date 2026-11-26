import uuid
from datetime import datetime
from sqlalchemy import Column, String, Float, Text, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db.session import Base


class PoliceIncident(Base):
    __tablename__ = "police_incidents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sos_id = Column(UUID(as_uuid=True), ForeignKey("sos_alerts.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="SET NULL"), nullable=True, index=True)
    incident_number = Column(String(64), unique=True, nullable=False)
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
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("severity IN ('low', 'medium', 'high', 'critical')", name="check_police_severity"),
        CheckConstraint("status IN ('new', 'acknowledged', 'in_progress', 'dispatched', 'resolved')", name="check_police_status"),
    )

    sos_alert = relationship("SOSAlert", back_populates="police_incidents")
    user = relationship("User")
    trip = relationship("Trip")
