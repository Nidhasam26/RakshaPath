import logging
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_db, get_current_user
from app.models.user import User
from app.schemas.safety_mode import (
    SafetyModeActivateRequest,
    SafetyCheckInConfirmRequest,
    SafetyLocationUpdateRequest,
    SafetyCheckInResponse,
    SafetyModeSessionResponse,
    SafetyModeStatusResponse,
)
from app.services.safety_mode_service import safety_mode_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/safety-mode", tags=["Safety Mode"])


@router.post(
    "/activate",
    response_model=SafetyModeSessionResponse,
    status_code=status.HTTP_200_OK,
    summary="Activate persistent Safety Mode protection session",
)
def activate_safety_mode(
    req: SafetyModeActivateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Activates an independent Safety Mode protection session:
    - Does NOT require an active journey (works with or without a trip).
    - Idempotent: Repeated requests return the active session without duplicate creation.
    - Configures check-in interval, grace period, escalation preferences, and trusted circle.
    - Schedules the initial check-in deadline in PostgreSQL.
    """
    if current_user.role in ("family", "police", "operator"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Traveller accounts can activate Safety Mode.",
        )
    try:
        session_resp = safety_mode_service.activate_session(db=db, user=current_user, req=req)
        return session_resp
    except Exception as exc:
        logger.error(f"Error activating safety mode for user {current_user.id}: {exc}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to activate Safety Mode: {str(exc)}",
        )


@router.get(
    "/current",
    response_model=SafetyModeStatusResponse,
    status_code=status.HTTP_200_OK,
    summary="Get user's current active Safety Mode session",
)
def get_current_safety_mode(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Retrieves the logged-in traveller's active Safety Mode session from PostgreSQL.
    Enables instant session and countdown timer recovery after browser refresh or tab reopen.
    """
    session_resp = safety_mode_service.get_current_session(db=db, user_id=current_user.id)
    if not session_resp:
        return SafetyModeStatusResponse(is_active=False, session=None)
    return SafetyModeStatusResponse(is_active=True, session=session_resp)


@router.post(
    "/stop",
    response_model=SafetyModeStatusResponse,
    status_code=status.HTTP_200_OK,
    summary="Stop active Safety Mode session",
)
def stop_safety_mode(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Terminates the user's active Safety Mode session:
    - Only the session owner can terminate their session.
    - Sets session status to 'completed'.
    - Cancels pending check-in timers.
    - Does NOT cancel or alter any active journey.
    """
    session_resp = safety_mode_service.stop_session(db=db, user_id=current_user.id)
    if not session_resp:
        return SafetyModeStatusResponse(is_active=False, session=None)
    return SafetyModeStatusResponse(is_active=False, session=session_resp)


@router.post(
    "/check-in/confirm",
    response_model=SafetyCheckInResponse,
    status_code=status.HTTP_200_OK,
    summary="Confirm safety check-in ('I am safe')",
)
def confirm_safety_check_in(
    req: SafetyCheckInConfirmRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Traveller confirms their wellbeing before the check-in timer or grace period expires:
    - Atomically marks the current check-in as 'confirmed'.
    - Updates telemetry coordinates if available.
    - Authoritatively calculates and schedules the next check-in deadline in PostgreSQL.
    """
    try:
        ci_resp = safety_mode_service.confirm_check_in(db=db, user_id=current_user.id, req=req)
        return ci_resp
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        )
    except Exception as exc:
        logger.error(f"Error confirming check-in for user {current_user.id}: {exc}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to confirm check-in: {str(exc)}",
        )


@router.post(
    "/location",
    response_model=SafetyModeStatusResponse,
    status_code=status.HTTP_200_OK,
    summary="Stream live GPS coordinates for active Safety Mode session",
)
def update_safety_location(
    req: SafetyLocationUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Streams actual device GPS coordinates for the active Safety Mode session.
    Persists location in PostgreSQL without exposing to unauthorized parties.
    """
    session_resp = safety_mode_service.update_location(db=db, user_id=current_user.id, req=req)
    if not session_resp:
        return SafetyModeStatusResponse(is_active=False, session=None)
    return SafetyModeStatusResponse(is_active=True, session=session_resp)
