import uuid
from datetime import datetime
from sqlalchemy import Column, String, Float, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from geoalchemy2 import Geometry

from app.db.session import Base


class Trip(Base):
    __tablename__ = "trips"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    route = Column(Geometry(geometry_type="LINESTRING", srid=4326, spatial_index=True), nullable=False)
    status = Column(String(32), default="active", nullable=False, index=True)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ended_at = Column(DateTime, nullable=True)
    last_seen_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    last_lat = Column(Float, nullable=True)
    last_lng = Column(Float, nullable=True)

    # Destination attributes
    destination_lat = Column(Float, nullable=True)
    destination_lng = Column(Float, nullable=True)
    destination_name = Column(String(255), nullable=True)

    # Spatial telemetry & deviation tracking fields
    last_known_location = Column(Geometry(geometry_type="POINT", srid=4326, spatial_index=True), nullable=True)
    is_deviated = Column(Boolean, default=False, nullable=False)
    deviation_meters = Column(Float, default=0.0, nullable=False)
    last_updated_at = Column(DateTime, nullable=True)

    __table_args__ = (
        CheckConstraint("status IN ('active', 'paused', 'completed', 'cancelled')", name="check_trip_status"),
    )

    user = relationship("User", back_populates="trips")
    locations = relationship("TripLocation", back_populates="trip", cascade="all, delete-orphan", order_by="TripLocation.recorded_at.desc()")
    notifications = relationship("NotificationSent", back_populates="trip", cascade="all, delete-orphan")
    in_app_notifications = relationship("Notification", back_populates="trip")
    sos_alerts = relationship("SOSAlert", back_populates="trip")
    shares = relationship("TripShare", back_populates="trip", cascade="all, delete-orphan", order_by="TripShare.created_at.desc()")


class TripLocation(Base):
    __tablename__ = "trip_locations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    speed_mps = Column(Float, nullable=True)
    recorded_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    location = Column(Geometry(geometry_type="POINT", srid=4326, spatial_index=True), nullable=True)

    trip = relationship("Trip", back_populates="locations")


class TripShare(Base):
    __tablename__ = "trip_shares"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trip_id = Column(UUID(as_uuid=True), ForeignKey("trips.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(64), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    is_revoked = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    trip = relationship("Trip", back_populates="shares")
