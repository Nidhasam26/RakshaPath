import uuid
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.core.deps import get_db, require_role
from app.core.security import decode_access_token
from app.models.user import User
from app.schemas.police import PoliceIncidentResponse, PoliceStatusUpdate, PoliceAnalyticsResponse
from app.services.police_service import police_service
from app.services.police_ws import police_ws_manager
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)

router = APIRouter(prefix="", tags=["Police Dashboard"])


@router.get(
    "/police/incidents",
    response_model=List[PoliceIncidentResponse],
    status_code=status.HTTP_200_OK,
    summary="List police incidents with optional status and severity filtering (Operator/Admin only)",
)
def list_incidents(
    status: Optional[str] = Query(None, description="Filter by status (new, acknowledged, dispatched, resolved)"),
    severity: Optional[str] = Query(None, description="Filter by severity (low, medium, high, critical)"),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    operator: User = Depends(require_role("operator", "admin")),
    db: Session = Depends(get_db),
):
    """
    Returns police incidents sorted by newest first.
    Includes simulated=True indicator until live emergency dispatch integrations are active.
    """
    incidents = police_service.get_incidents(
        db, status=status, severity=severity, limit=limit, offset=offset
    )
    return incidents


@router.get(
    "/police/incidents/{incident_id}",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Get details of a specific police incident (Operator/Admin only)",
)
def get_incident(
    incident_id: uuid.UUID,
    operator: User = Depends(require_role("operator", "admin")),
    db: Session = Depends(get_db),
):
    incident = police_service.get_incident_by_id(db, incident_id=incident_id)
    if not incident:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Police incident not found.")
    return incident


@router.patch(
    "/police/incidents/{incident_id}/status",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Update incident workflow status (Operator/Admin only)",
)
def update_status(
    incident_id: uuid.UUID,
    status_in: PoliceStatusUpdate,
    operator: User = Depends(require_role("operator", "admin")),
    db: Session = Depends(get_db),
):
    """
    Transitions incident between: new -> acknowledged -> dispatched -> resolved.
    Broadcasts state change to connected operators via WebSocket.
    """
    try:
        incident = police_service.update_incident_status(db, incident_id=incident_id, status_update=status_in)
        return incident
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get(
    "/police/analytics",
    response_model=PoliceAnalyticsResponse,
    status_code=status.HTTP_200_OK,
    summary="Get aggregate police dispatch and incident analytics (Operator/Admin only)",
)
def get_analytics(
    operator: User = Depends(require_role("operator", "admin")),
    db: Session = Depends(get_db),
):
    """Returns total, active, resolved, severity distribution, status breakdown, and response times."""
    return police_service.get_analytics(db)


@router.websocket("/ws/police")
async def police_websocket(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
):
    """
    Real-time WebSocket endpoint pushing live SOS incidents and status changes to operators.
    Requires a valid JWT access token for a user with 'operator' or 'admin' role.
    """
    # 1. Authenticate token (query parameter or Sec-WebSocket-Protocol / Authorization)
    auth_token = token
    if not auth_token:
        # Check Authorization header if passed
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            auth_token = auth_header.split(" ", 1)[1]

    if not auth_token:
        logger.warning("Police WebSocket connection rejected: missing access token.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    payload = decode_access_token(auth_token)
    if not payload or not payload.get("sub"):
        logger.warning("Police WebSocket connection rejected: invalid or expired token.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    user_id_str = payload.get("sub")
    import app.db.session
    with app.db.session.SessionLocal() as db:
        user = db.query(User).filter(User.id == uuid.UUID(user_id_str)).first()
        if not user or user.role not in ("operator", "admin"):
            logger.warning(f"Police WebSocket connection rejected: user {user_id_str} is not an operator or admin.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

    # 2. Accept and manage connection
    await police_ws_manager.connect(websocket)
    try:
        while True:
            # Keep socket alive and listen for client pings
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        police_ws_manager.disconnect(websocket)
    except Exception as e:
        logger.debug(f"Police WebSocket closed with error: {e}")
        police_ws_manager.disconnect(websocket)
