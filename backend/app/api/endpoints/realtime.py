import uuid
import logging
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query, status

from app.core.security import decode_access_token
from app.models.user import User
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Real-Time"])


@router.websocket("/ws/user")
@router.websocket("/ws/traveller")
async def user_websocket(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
):
    """
    Authenticated real-time WebSocket channel for Travellers.
    Pushes live trip alerts (hazards ahead, deviation warnings), SOS updates, and notifications.
    Strictly scoped to the authenticated user.
    Supports client heartbeats ('ping' -> 'pong') and validates token expiry.
    """
    auth_token = token
    if not auth_token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            auth_token = auth_header.split(" ", 1)[1]

    if not auth_token:
        logger.warning("User WebSocket rejected: missing access token.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    payload = decode_access_token(auth_token)
    if not payload or not payload.get("sub"):
        logger.warning("User WebSocket rejected: invalid token.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    exp_ts = payload.get("exp")
    token_exp = datetime.fromtimestamp(exp_ts, tz=timezone.utc) if exp_ts else None
    if token_exp and datetime.now(timezone.utc) > token_exp:
        logger.warning("User WebSocket rejected: token expired.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    user_id_str = payload.get("sub")
    import app.db.session
    with app.db.session.SessionLocal() as db:
        user = db.query(User).filter(User.id == uuid.UUID(user_id_str)).first()
        if not user:
            logger.warning(f"User WebSocket rejected: user {user_id_str} not found.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

    await ws_manager.connect_user(websocket, user_id=user.id, role=user.role, token_exp=token_exp)
    try:
        while True:
            if token_exp and datetime.now(timezone.utc) > token_exp:
                logger.info(f"User WebSocket token expired for {user.id}. Terminating connection.")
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
        logger.debug(f"User WebSocket closed: {e}")
        ws_manager.disconnect(websocket)
