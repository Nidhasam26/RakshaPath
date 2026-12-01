import secrets
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
import uuid

from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models.live_share import LiveLocationShare
from app.models.user import User
from app.schemas.live_share import (
    LiveShareCreate,
    LiveShareResponse,
    LiveLocationUpdate,
    LiveLocationPublicResponse,
)
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)

class LiveShareService:
    def create_sharing_session(
        self,
        db: Session,
        user_id: uuid.UUID,
        share_in: LiveShareCreate,
    ) -> Tuple[LiveLocationShare, str]:
        """
        Creates an independent Live Location Sharing session without a journey.
        Generates a 32-character unguessable secret token and stores only its SHA-256 hash.
        """
        # Revoke any prior active live share sessions for this user
        db.query(LiveLocationShare).filter(
            LiveLocationShare.user_id == user_id,
            LiveLocationShare.is_revoked == False,
        ).update({"is_revoked": True})

        raw_token = secrets.token_urlsafe(24)
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        expires_at = datetime.now(timezone.utc) + timedelta(hours=share_in.duration_hours)

        session = LiveLocationShare(
            user_id=user_id,
            token_hash=token_hash,
            expires_at=expires_at,
            is_revoked=False,
            created_at=datetime.now(timezone.utc),
        )
        db.add(session)
        db.commit()
        db.refresh(session)
        return session, raw_token

    def get_session_by_token(self, db: Session, raw_token: str) -> Optional[LiveLocationShare]:
        """Look up live sharing session by raw token SHA-256 hash."""
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        session = db.query(LiveLocationShare).filter(
            LiveLocationShare.token_hash == token_hash
        ).first()
        return session

    def get_public_location(self, db: Session, raw_token: str) -> Optional[LiveLocationPublicResponse]:
        """
        Returns sanitized non-identifying telemetry for an authorized recipient.
        Rejects revoked or expired sessions with None.
        """
        session = self.get_session_by_token(db, raw_token)
        if not session or session.is_revoked:
            return None

        now_utc = datetime.now(timezone.utc)
        exp = session.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)

        if now_utc > exp:
            return None

        # Fetch traveller display name safely
        traveller = db.query(User).filter(User.id == session.user_id).first()
        name = traveller.name if traveller else "Live Traveller"

        return LiveLocationPublicResponse(
            session_id=session.id,
            status="active",
            traveller_name=name,
            current_lat=session.current_lat,
            current_lng=session.current_lng,
            accuracy_m=session.accuracy_m,
            speed_mps=session.speed_mps,
            last_updated_at=session.last_updated_at,
            expires_at=session.expires_at,
            is_expired=False,
        )

    def record_location_update(
        self,
        db: Session,
        user_id: uuid.UUID,
        loc_in: LiveLocationUpdate,
    ) -> Optional[LiveLocationShare]:
        """
        Updates the traveller's current GPS position on active sharing session(s)
        and broadcasts to subscribed WebSockets.
        """
        now_utc = datetime.now(timezone.utc)
        sessions = db.query(LiveLocationShare).filter(
            LiveLocationShare.user_id == user_id,
            LiveLocationShare.is_revoked == False,
            LiveLocationShare.expires_at > now_utc,
        ).all()

        if not sessions:
            return None

        rec_time = loc_in.recorded_at or now_utc
        point_geom = f"SRID=4326;POINT({loc_in.lng} {loc_in.lat})"

        for s in sessions:
            s.current_lat = loc_in.lat
            s.current_lng = loc_in.lng
            s.accuracy_m = loc_in.accuracy_m
            s.speed_mps = loc_in.speed_mps
            s.last_updated_at = rec_time
            s.current_location = func.ST_GeomFromEWKT(point_geom)

        db.commit()

        # Broadcast live telemetry event
        event_payload = {
            "current_lat": loc_in.lat,
            "current_lng": loc_in.lng,
            "accuracy_m": loc_in.accuracy_m,
            "speed_mps": loc_in.speed_mps,
            "last_updated_at": rec_time.isoformat(),
            "status": "active",
        }
        for s in sessions:
            ws_manager.broadcast_sync(channel="live_share", target_id=s.id, event="live_location_updated", data=event_payload)

        return sessions[0]

    def revoke_session(self, db: Session, user_id: uuid.UUID, session_id: Optional[uuid.UUID] = None) -> bool:
        """Revokes one or all active live sharing sessions for this traveller."""
        query = db.query(LiveLocationShare).filter(
            LiveLocationShare.user_id == user_id,
            LiveLocationShare.is_revoked == False,
        )
        if session_id:
            query = query.filter(LiveLocationShare.id == session_id)

        sessions = query.all()
        if not sessions:
            return False

        for s in sessions:
            s.is_revoked = True
            # Broadcast revocation event to close recipient websockets
            ws_manager.broadcast_sync(channel="live_share", target_id=s.id, event="live_share_revoked", data={"status": "revoked"})

        db.commit()
        return True

live_share_service = LiveShareService()
