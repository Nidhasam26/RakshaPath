import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Request, Form, Header
from sqlalchemy.orm import Session

from app.core.deps import get_db, get_current_user
from app.models.user import User
from app.schemas.sos import SOSCreate, SOSCancelRequest, SOSResponse, TwilioCallbackResponse
from app.services.sos_service import sos_service
from app.models.police import PoliceIncident
from app.models.sos import SOSRetryQueue

router = APIRouter(prefix="/sos", tags=["SOS"])


def _map_sos_response(sos, db: Session) -> SOSResponse:
    incident = db.query(PoliceIncident).filter(PoliceIncident.sos_id == sos.id).first()
    queued_count = (
        db.query(SOSRetryQueue)
        .filter(SOSRetryQueue.sos_id == sos.id, SOSRetryQueue.status == "queued")
        .count()
    )
    note_str = sos.note or ""
    loc_unavailable = sos.lat == 0.0 and sos.lng == 0.0 and "[Location unavailable]" in note_str
    loc_source = (
        "unavailable"
        if loc_unavailable
        else "active_trip"
        if incident and incident.description and "[from active trip]" in incident.description
        else "gps"
    )
    return SOSResponse(
        id=sos.id,
        user_id=sos.user_id,
        trip_id=sos.trip_id,
        lat=sos.lat,
        lng=sos.lng,
        location_available=not loc_unavailable,
        location_source=loc_source,
        channel=sos.channel,
        status=sos.status,
        failure_reason=sos.failure_reason,
        twilio_message_sid=sos.twilio_message_sid,
        contacts_notified_count=sos.contacts_notified_count,
        queued_contacts_count=queued_count,
        created_at=sos.created_at,
        cancelled_at=sos.cancelled_at,
        closed_at=sos.closed_at,
        note=sos.note,
        idempotency_key=getattr(sos, "idempotency_key", None),
        police_incident_id=incident.id if incident else None,
        police_incident_number=incident.incident_number if incident else None,
    )


@router.post(
    "",
    response_model=SOSResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Trigger emergency SOS panic distress alert",
)
def create_sos(
    sos_in: SOSCreate,
    x_idempotency_key: Optional[str] = Header(None, alias="X-Idempotency-Key"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Creates an emergency SOS alert:
    - Resolves coordinates (from request body or fallback to active trip).
    - Links to active trip if available.
    - Prevents duplicate SOS alerts using idempotency key.
    - Creates a police incident.
    - Notifies emergency contacts via Twilio SMS (or queues honestly if unconfigured).
    """
    if not sos_in.idempotency_key and x_idempotency_key:
        sos_in.idempotency_key = x_idempotency_key
    sos = sos_service.create_sos(db, user=current_user, sos_in=sos_in)
    return _map_sos_response(sos, db)


@router.post(
    "/{sos_id}/cancel",
    response_model=SOSResponse,
    status_code=status.HTTP_200_OK,
    summary="Cancel an active SOS distress alert",
)
def cancel_sos(
    sos_id: uuid.UUID,
    cancel_in: Optional[SOSCancelRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Cancels an active SOS alert for the logged-in user."""
    try:
        reason = cancel_in.reason if cancel_in else None
        sos = sos_service.cancel_sos(db, sos_id=sos_id, user_id=current_user.id, reason=reason)
        return _map_sos_response(sos, db)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post(
    "/{sos_id}/retry",
    response_model=SOSResponse,
    status_code=status.HTTP_200_OK,
    summary="Retry pending contact notifications for an SOS alert",
)
def retry_sos(
    sos_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retries queued contact SMS dispatches for an SOS alert owned by the logged-in user."""
    try:
        sos = sos_service.retry_sos(db, sos_id=sos_id, user_id=current_user.id)
        return _map_sos_response(sos, db)
    except ValueError as e:
        msg = str(e)
        code = status.HTTP_400_BAD_REQUEST if "cancelled" in msg.lower() else status.HTTP_404_NOT_FOUND
        raise HTTPException(status_code=code, detail=msg)


@router.get(
    "",
    response_model=List[SOSResponse],
    status_code=status.HTTP_200_OK,
    summary="Retrieve SOS distress history for logged-in user",
)
def get_sos_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Returns SOS alerts triggered by current user, ordered newest first."""
    alerts = sos_service.get_user_sos_history(db, user_id=current_user.id)
    return [_map_sos_response(sos, db) for sos in alerts]


@router.get(
    "/{sos_id}",
    response_model=SOSResponse,
    status_code=status.HTTP_200_OK,
    summary="Retrieve details of a specific SOS alert",
)
def get_sos_detail(
    sos_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Returns details of a specific SOS alert if owned by user or if police/operator/admin."""
    user_id = current_user.id if current_user.role not in ("operator", "admin", "police") else None
    sos = sos_service.get_sos_detail(db, sos_id=sos_id, user_id=user_id)
    if not sos:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="SOS alert not found.")
    return _map_sos_response(sos, db)


@router.post(
    "/twilio-callback",
    response_model=TwilioCallbackResponse,
    status_code=status.HTTP_200_OK,
    summary="Twilio webhook callback for SMS delivery status updates",
)
async def twilio_callback(
    request: Request,
    db: Session = Depends(get_db),
):
    """
    Receives Twilio status callback (supports Form data or JSON payload):
    Updates SOS status to 'sent', 'delivery_confirmed', or 'failed' based on MessageStatus.
    """
    body = {}
    raw_bytes = await request.body()
    if raw_bytes:
        import json
        from urllib.parse import parse_qs
        decoded = raw_bytes.decode("utf-8", errors="replace")
        try:
            body = json.loads(decoded)
        except Exception:
            parsed = parse_qs(decoded)
            body = {k: v[0] if isinstance(v, list) and v else v for k, v in parsed.items()}

    # Also check request.query_params
    message_sid = body.get("MessageSid") or body.get("SmsSid") or request.query_params.get("MessageSid") or ""
    message_status = body.get("MessageStatus") or body.get("SmsStatus") or request.query_params.get("MessageStatus") or "unknown"

    if message_sid:
        sos_service.handle_twilio_callback(db, message_sid=message_sid, message_status=message_status)

    return TwilioCallbackResponse(
        status="processed",
        message_sid=message_sid,
        delivery_status=message_status,
    )
