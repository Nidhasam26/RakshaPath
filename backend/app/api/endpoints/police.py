import uuid
import logging
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.core.deps import get_db, require_role
from app.core.security import decode_access_token
from app.models.user import User
from app.schemas.police import (
    PoliceIncidentResponse,
    PoliceStatusUpdate,
    PoliceAnalyticsResponse,
    PoliceAssignRequest,
    PoliceAcknowledgeRequest,
    PoliceInvestigateRequest,
    PoliceResolveRequest,
    PoliceReopenRequest,
    PoliceIncidentEventResponse,
    PoliceIncidentReportResponse,
    TravellerSafetyOverviewResponse,
)
from app.services.police_service import police_service
from app.services.websocket_manager import ws_manager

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
    operator: User = Depends(require_role("operator", "admin", "police")),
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
    operator: User = Depends(require_role("operator", "admin", "police")),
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
    operator: User = Depends(require_role("operator", "admin", "police")),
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


@router.post(
    "/police/incidents/{incident_id}/acknowledge",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Acknowledge a police incident (Operator/Admin only)",
)
def acknowledge_incident(
    incident_id: uuid.UUID,
    ack_in: Optional[PoliceAcknowledgeRequest] = None,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    """Marks incident status as acknowledged with timestamp and operator record."""
    try:
        ack_by = (ack_in.acknowledged_by if ack_in and ack_in.acknowledged_by else None) or operator.name or operator.email
        return police_service.acknowledge_incident(db, incident_id=incident_id, acknowledged_by=ack_by)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post(
    "/police/incidents/{incident_id}/assign",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Assign police incident to officer/unit (Operator/Admin only)",
)
def assign_incident(
    incident_id: uuid.UUID,
    assign_in: PoliceAssignRequest,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    """Assigns incident to designated officer and advances status to in_progress."""
    try:
        return police_service.assign_incident(db, incident_id=incident_id, assigned_officer=assign_in.assigned_officer)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get(
    "/police/travellers-overview",
    response_model=TravellerSafetyOverviewResponse,
    status_code=status.HTTP_200_OK,
    summary="Get platform-wide safety overview and traveller safety roster (Police/Admin only)",
)
def get_travellers_overview(
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    """
    Returns actual counts for registered travellers, active journeys, active SOS alerts,
    open incidents, resolved incidents, and currently active live location sharing sessions.
    Provides explicit safety statuses per traveller:
    - SOS Active
    - Incident Open
    - Location Sharing Active
    - Location Unavailable
    - No Active Alert
    """
    return police_service.get_traveller_safety_overview(db)


@router.get(
    "/police/incidents/{incident_id}/timeline",
    response_model=List[PoliceIncidentEventResponse],
    status_code=status.HTTP_200_OK,
    summary="Get chronological incident history and audit events (Police/Admin only)",
)
def get_incident_timeline(
    incident_id: uuid.UUID,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    incident = police_service.get_incident_by_id(db, incident_id=incident_id)
    if not incident:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Police incident not found.")
    return incident.events or []


@router.post(
    "/police/incidents/{incident_id}/investigate",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Record investigation notes and advance status to under_investigation (Police/Admin only)",
)
def investigate_incident(
    incident_id: uuid.UUID,
    investigate_in: PoliceInvestigateRequest,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    try:
        officer = investigate_in.assigned_officer or operator.name or operator.email
        return police_service.investigate_incident(
            db,
            incident_id=incident_id,
            investigation_notes=investigate_in.investigation_notes,
            assigned_officer=officer,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post(
    "/police/incidents/{incident_id}/resolve",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Resolve police incident with resolution notes and completion timestamp (Police/Admin only)",
)
def resolve_incident(
    incident_id: uuid.UUID,
    resolve_in: PoliceResolveRequest,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    try:
        officer = resolve_in.resolved_by or operator.name or operator.email
        return police_service.resolve_incident(
            db,
            incident_id=incident_id,
            resolution_notes=resolve_in.resolution_notes,
            resolved_by=officer,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post(
    "/police/incidents/{incident_id}/reopen",
    response_model=PoliceIncidentResponse,
    status_code=status.HTTP_200_OK,
    summary="Reopen previously resolved police incident (Police/Admin only)",
)
def reopen_incident(
    incident_id: uuid.UUID,
    reopen_in: PoliceReopenRequest,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    try:
        officer = reopen_in.reopened_by or operator.name or operator.email
        return police_service.reopen_incident(
            db,
            incident_id=incident_id,
            reopen_reason=reopen_in.reopen_reason,
            reopened_by=officer,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.get(
    "/police/incidents/{incident_id}/report",
    response_model=PoliceIncidentReportResponse,
    status_code=status.HTTP_200_OK,
    summary="Generate complete incident report with timeline and resolution details (Police/Admin only)",
)
def get_incident_report(
    incident_id: uuid.UUID,
    operator: User = Depends(require_role("operator", "admin", "police")),
    db: Session = Depends(get_db),
):
    report = police_service.get_incident_report(db, incident_id=incident_id)
    if not report:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Police incident not found.")
    return report


@router.get(
    "/police/analytics",
    response_model=PoliceAnalyticsResponse,
    status_code=status.HTTP_200_OK,
    summary="Get aggregate police dispatch and incident analytics (Operator/Admin only)",
)
def get_analytics(
    operator: User = Depends(require_role("operator", "admin", "police")),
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
    Requires a valid JWT access token for a user with 'operator', 'admin', or 'police' role.
    Supports client heartbeats ('ping' -> 'pong') and validates token expiry.
    """
    # 1. Authenticate token (query parameter or Sec-WebSocket-Protocol / Authorization)
    auth_token = token
    if not auth_token:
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

    # Check token expiration timestamp
    exp_ts = payload.get("exp")
    token_exp = datetime.fromtimestamp(exp_ts, tz=timezone.utc) if exp_ts else None
    if token_exp and datetime.now(timezone.utc) > token_exp:
        logger.warning("Police WebSocket connection rejected: token has expired.")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    user_id_str = payload.get("sub")
    import app.db.session
    with app.db.session.SessionLocal() as db:
        user = db.query(User).filter(User.id == uuid.UUID(user_id_str)).first()
        if not user or user.role not in ("operator", "admin", "police") or (hasattr(user, "is_active") and not user.is_active):
            logger.warning(f"Police WebSocket connection rejected: user {user_id_str} is unauthorized or deactivated.")
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

    # 2. Accept and manage connection via centralized ws_manager
    await ws_manager.connect_police(websocket, operator_id=user.id, role=user.role, token_exp=token_exp)
    try:
        while True:
            # Check token expiration on each loop iteration
            if token_exp and datetime.now(timezone.utc) > token_exp:
                logger.info(f"Police WebSocket token expired for {user.id}. Terminating connection.")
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
        logger.debug(f"Police WebSocket closed with error: {e}")
        ws_manager.disconnect(websocket)
