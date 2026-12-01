import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Boolean, DateTime, Float, ForeignKey
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from geoalchemy2 import Geometry

from app.db.session import Base, utcnow

class LiveLocationShare(Base):
    __tablename__ = "live_location_shares"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(64), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    is_revoked = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    
    # Latest telemetry
    current_lat = Column(Float, nullable=True)
    current_lng = Column(Float, nullable=True)
    accuracy_m = Column(Float, nullable=True)
    speed_mps = Column(Float, nullable=True)
    last_updated_at = Column(DateTime, nullable=True)
    current_location = Column(Geometry(geometry_type="POINT", srid=4326, spatial_index=True), nullable=True)

    user = relationship("User", foreign_keys=[user_id])
