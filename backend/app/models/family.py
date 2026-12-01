import uuid
from datetime import datetime
from sqlalchemy import Column, String, DateTime, Boolean, ForeignKey, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db.session import Base, utcnow


class GuardianInvitation(Base):
    __tablename__ = "guardian_invitations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    traveller_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    invitee_email = Column(String(255), nullable=False, index=True)
    token_hash = Column(String(64), unique=True, nullable=False, index=True)
    status = Column(String(32), default="pending", nullable=False, index=True)
    can_view_live_location = Column(Boolean, default=True, nullable=False)
    can_view_trips = Column(Boolean, default=True, nullable=False)
    can_receive_sos = Column(Boolean, default=True, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    accepted_at = Column(DateTime, nullable=True)

    __table_args__ = (
        CheckConstraint("status IN ('pending', 'accepted', 'expired', 'revoked')", name="check_invitation_status"),
    )

    traveller = relationship("User", foreign_keys=[traveller_id])


class GuardianRelationship(Base):
    __tablename__ = "guardian_relationships"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    traveller_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    guardian_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(32), default="active", nullable=False, index=True)
    can_view_live_location = Column(Boolean, default=True, nullable=False)
    can_view_trips = Column(Boolean, default=True, nullable=False)
    can_receive_sos = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    revoked_at = Column(DateTime, nullable=True)

    __table_args__ = (
        CheckConstraint("status IN ('active', 'revoked')", name="check_relationship_status"),
    )

    traveller = relationship("User", foreign_keys=[traveller_id])
    guardian = relationship("User", foreign_keys=[guardian_id])


class AccountAuditLog(Base):
    __tablename__ = "account_audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    actor_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    target_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    action = Column(String(64), nullable=False, index=True)
    metadata_json = Column(String(1024), nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False, index=True)

    actor = relationship("User", foreign_keys=[actor_user_id])
    target = relationship("User", foreign_keys=[target_user_id])
