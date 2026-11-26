import json
import hashlib
import logging
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.core.deps import get_db
from app.models.trip import TripShare
from app.schemas.trip import SharedTripPublicResponse
from app.services.trip_service import trip_service
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Trip Sharing"])


@router.get("/shared/{token}", response_model=SharedTripPublicResponse, status_code=status.HTTP_200_OK)
def get_shared_trip(
    token: str,
    db: Session = Depends(get_db),
):
    """
    Public live trip tracking endpoint.
    Requires no login. Returns strictly minimal non-identifying telemetry:
    location, progress percentage, trip status, and last-updated timestamp.
    """
    result = trip_service.get_shared_trip_public(db=db, token=token)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared trip link is invalid or has expired.",
        )
    return result


@router.websocket("/ws/shared/{token}")
async def shared_trip_websocket(
    websocket: WebSocket,
    token: str,
):
    """
    Real-time WebSocket endpoint for authorized Family members tracking a shared trip.
    Requires no user JWT, but cryptographically validates the secret sharing token.
    Rejects expired or revoked tokens immediately.
    Broadcasts live breadcrumb coordinates, deviation alerts, and emergency SOS statuses.
    """
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    now_utc = datetime.now(timezone.utc)

    import app.db.session
    with app.db.session.SessionLocal() as db:
        share = db.query(TripShare).filter(TripShare.token_hash == token_hash).first()
        if not share or share.is_revoked:
            logger.warning("Shared trip WebSocket rejected: invalid or revoked token.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        expires_at = share.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if now_utc > expires_at:
            logger.warning("Shared trip WebSocket rejected: share token has expired.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        trip_id = share.trip_id
        initial_payload = trip_service.get_shared_trip_public(db=db, token=token)

    # Accept connection and register with trip channel
    await ws_manager.connect_trip_share(websocket, trip_id=trip_id)

    # Push initial telemetry snapshot upon connection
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
            # Enforce token expiry over the lifetime of the connection
            if datetime.now(timezone.utc) > expires_at:
                logger.info(f"Shared trip token expired for trip {trip_id}. Closing connection.")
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
    except Exception as e:
        logger.debug(f"Shared trip WebSocket closed: {e}")
        ws_manager.disconnect(websocket)
