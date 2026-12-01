import json
import uuid
from datetime import datetime, timezone
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_db, require_role
from app.core.security import hash_password
from app.models.user import User
from app.models.family import AccountAuditLog
from app.services.hazard_service import hazard_service
from app.schemas.hazard import IngestSummaryResponse
from app.schemas.admin import (
    PoliceAccountCreate,
    AccountStatusUpdate,
    AdminUserResponse,
    AccountAuditLogResponse,
)

router = APIRouter(prefix="/admin", tags=["Admin"])


def _record_audit_log(
    db: Session,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
    action: str,
    metadata: dict,
) -> AccountAuditLog:
    entry = AccountAuditLog(
        id=uuid.uuid4(),
        actor_user_id=actor_id,
        target_user_id=target_id,
        action=action,
        metadata_json=json.dumps(metadata),
        created_at=datetime.now(timezone.utc),
    )
    db.add(entry)
    return entry


@router.post(
    "/ingest",
    response_model=IngestSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Trigger immediate hazard ingestion across active connectors (Admin only)",
)
def admin_trigger_ingest(
    bbox: Optional[str] = Query(None, description="Optional bounding box in format min_lon,min_lat,max_lon,max_lat"),
    source: Optional[str] = Query(None, description="Optional single connector source to ingest (tomtom, open_meteo)"),
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_role("admin")),
):
    sources = [source] if source else None
    summary = hazard_service.ingest_all(db=None, bbox=bbox, sources=sources)
    return summary


@router.post(
    "/police-accounts",
    response_model=AdminUserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Provision a new Police Officer or Operator account (Admin only)",
)
def provision_police_account(
    payload: PoliceAccountCreate,
    admin_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    existing_email = db.query(User).filter(User.email == payload.email).first()
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists.",
        )

    if payload.phone:
        existing_phone = db.query(User).filter(User.phone == payload.phone).first()
        if existing_phone:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this phone number already exists.",
            )

    if payload.badge_number:
        existing_badge = db.query(User).filter(User.badge_number == payload.badge_number).first()
        if existing_badge:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An officer account with this badge number already exists.",
            )

    new_user = User(
        id=uuid.uuid4(),
        name=payload.name,
        email=payload.email,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
        badge_number=payload.badge_number,
        station=payload.station,
    )
    db.add(new_user)
    db.flush()

    _record_audit_log(
        db=db,
        actor_id=admin_user.id,
        target_id=new_user.id,
        action=f"provision_{payload.role}_account",
        metadata={
            "role": new_user.role,
            "badge_number": new_user.badge_number,
            "station": new_user.station,
            "is_active": True,
        },
    )

    db.commit()
    db.refresh(new_user)
    return new_user


@router.get(
    "/accounts",
    response_model=List[AdminUserResponse],
    status_code=status.HTTP_200_OK,
    summary="List accounts with optional role filtering (Admin only)",
)
def list_accounts(
    role: Optional[str] = Query(None, description="Filter by role (police, operator, user, family, admin)"),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    query = db.query(User)
    if role:
        query = query.filter(User.role == role.strip().lower())
    users = query.order_by(User.created_at.desc()).offset(offset).limit(limit).all()
    return users


@router.patch(
    "/accounts/{account_id}/status",
    response_model=AdminUserResponse,
    status_code=status.HTTP_200_OK,
    summary="Activate or deactivate a user account (Admin only)",
)
def update_account_status(
    account_id: uuid.UUID,
    payload: AccountStatusUpdate,
    admin_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    if account_id == admin_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrators cannot deactivate their own account.",
        )

    target_user = db.query(User).filter(User.id == account_id).first()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")

    previous_status = bool(target_user.is_active)
    target_user.is_active = payload.is_active

    _record_audit_log(
        db=db,
        actor_id=admin_user.id,
        target_id=target_user.id,
        action="activate_account" if payload.is_active else "deactivate_account",
        metadata={
            "role": target_user.role,
            "previous_is_active": previous_status,
            "new_is_active": payload.is_active,
            "reason": payload.reason,
        },
    )

    db.commit()
    db.refresh(target_user)
    return target_user


@router.get(
    "/audit-logs",
    response_model=List[AccountAuditLogResponse],
    status_code=status.HTTP_200_OK,
    summary="Retrieve administrative account audit logs (Admin only)",
)
def list_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    admin_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    logs = (
        db.query(AccountAuditLog)
        .order_by(AccountAuditLog.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    results = []
    for entry in logs:
        parsed_meta = {}
        if entry.metadata_json:
            try:
                parsed_meta = json.loads(entry.metadata_json)
            except Exception:
                parsed_meta = {}
        results.append(
            AccountAuditLogResponse(
                id=entry.id,
                actor_user_id=entry.actor_user_id,
                actor_name=entry.actor.name if entry.actor else None,
                actor_email=entry.actor.email if entry.actor else None,
                target_user_id=entry.target_user_id,
                target_name=entry.target.name if entry.target else None,
                target_email=entry.target.email if entry.target else None,
                action=entry.action,
                metadata=parsed_meta,
                created_at=entry.created_at,
            )
        )
    return results
