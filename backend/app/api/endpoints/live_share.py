import json
import hashlib
import logging
from datetime import datetime, timezone
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.core.deps import get_db, get_current_user
from app.models.user import User
from app.models.live_share import LiveLocationShare
from app.schemas.live_share import (
    LiveShareCreate,
    LiveShareResponse,
    LiveLocationUpdate,
    LiveLocationPublicResponse,
)
from app.services.live_share_service import live_share_service
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Live Location Sharing"])


@router.post("/location-share/session", response_model=LiveShareResponse, status_code=status.HTTP_201_CREATED)
def create_live_share_session(
    share_in: LiveShareCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Traveller creates an independent Live Location Sharing session without starting a journey.
    Generates a secure, unique sharing token returned once.
    """
    if current_user.role in ("family", "police", "operator"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Traveller accounts can initiate live location sharing.",
        )
    session, raw_token = live_share_service.create_sharing_session(db, current_user.id, share_in)
    return LiveShareResponse(
        id=session.id,
        share_token=raw_token,
        share_url=f"/shared-live/{raw_token}",
        expires_at=session.expires_at,
        created_at=session.created_at,
        is_revoked=session.is_revoked,
    )


@router.post("/location-share/locations", status_code=status.HTTP_200_OK)
def update_live_location(
    loc_in: LiveLocationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Traveller streams device GPS updates for their active live location sharing session.
    Broadcasts real-time coordinates to authorized recipient WebSockets.
    """
    updated = live_share_service.record_location_update(db, current_user.id, loc_in)
    if not updated:
        return {"status": "inactive", "message": "No active live location sharing session found."}
    return {
        "status": "active",
        "current_lat": updated.current_lat,
        "current_lng": updated.current_lng,
        "accuracy_m": updated.accuracy_m,
        "last_updated_at": updated.last_updated_at,
    }


@router.delete("/location-share/session", status_code=status.HTTP_200_OK)
def revoke_live_share_session(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Traveller immediately stops sharing and revokes their live sharing session.
    """
    revoked = live_share_service.revoke_session(db, current_user.id)
    if not revoked:
        return {"status": "noop", "message": "No active session was found to revoke."}
    return {"status": "revoked", "message": "Live location sharing stopped immediately."}


@router.get("/shared-live/{token}", response_model=LiveLocationPublicResponse, status_code=status.HTTP_200_OK)
def get_shared_live_location(
    token: str,
    db: Session = Depends(get_db),
):
    """
    Recipient view for independent Live Location Sharing.
    Validates token hash, checks expiry, and returns latest non-identifying telemetry.
    """
    result = live_share_service.get_public_location(db, token)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Live location sharing link is invalid, expired, or has been stopped.",
        )
    return result


@router.websocket("/ws/shared-live/{token}")
async def shared_live_websocket(
    websocket: WebSocket,
    token: str,
):
    """
    Real-time WebSocket endpoint for recipients tracking independent Live Location Sharing.
    Subscribes to live_share channel and streams real-time GPS updates.
    """
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    now_utc = datetime.now(timezone.utc)

    import app.db.session
    with app.db.session.SessionLocal() as db:
        session = db.query(LiveLocationShare).filter(LiveLocationShare.token_hash == token_hash).first()
        if not session or session.is_revoked:
            logger.warning("Shared live WebSocket rejected: invalid or revoked token.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        expires_at = session.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if now_utc > expires_at:
            logger.warning("Shared live WebSocket rejected: token expired.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        session_id = session.id
        initial_payload = live_share_service.get_public_location(db, token)

    # Accept connection and register with live_share channel
    await ws_manager.connect_live_share(websocket, session_id=session_id)

    # Send initial telemetry snapshot
    if initial_payload:
        try:
            await websocket.send_text(json.dumps({
                "event": "initial_state",
                "data": initial_payload.model_dump(mode="json"),
                "timestamp": now_utc.isoformat(),
            }))
        except Exception as e:
            logger.debug(f"Could not send initial snapshot: {e}")

    try:
        while True:
            if datetime.now(timezone.utc) > expires_at:
                logger.info(f"Live share token expired for session {session_id}. Closing connection.")
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                break

            data = await websocket.receive_text()
            if data in ("ping", '{"type":"ping"}', '{"type": "ping"}'):
                ws_manager.record_heartbeat(websocket)
                if data == "ping":
                    await websocket.send_text("pong")
                else:
                    await websocket.send_text('{"type":"pong"}')
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
