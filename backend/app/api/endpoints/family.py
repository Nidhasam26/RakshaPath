import uuid
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_db, get_current_user
from app.core.security import create_access_token
from app.models.user import User
from app.schemas.family import (
    GuardianInvitationCreate,
    GuardianInvitationResponse,
    GuardianInvitationAccept,
    GuardianRelationshipUpdate,
    GuardianRelationshipResponse,
    FamilySharedTripSummary,
    FamilySafetyAlertResponse,
)
from app.schemas.trip import TripResponse
from app.api.endpoints.trips import format_trip_response
from app.services.family_service import family_service

router = APIRouter(prefix="/family", tags=["Family Guardian"])


@router.post(
    "/invitations",
    response_model=GuardianInvitationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a secure guardian invitation token",
)
def create_invitation(
    payload: GuardianInvitationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role not in ("user",):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Traveller accounts can issue family guardian invitations.",
        )
    try:
        invitation, raw_token = family_service.create_invitation(
            db=db,
            traveller=current_user,
            invitee_email=payload.invitee_email,
            duration_days=payload.duration_days,
            can_view_live_location=payload.can_view_live_location,
            can_view_trips=payload.can_view_trips,
            can_receive_sos=payload.can_receive_sos,
        )
        return GuardianInvitationResponse(
            id=invitation.id,
            traveller_id=invitation.traveller_id,
            traveller_name=current_user.name,
            invitee_email=invitation.invitee_email,
            status=invitation.status,
            can_view_live_location=invitation.can_view_live_location,
            can_view_trips=invitation.can_view_trips,
            can_receive_sos=invitation.can_receive_sos,
            expires_at=invitation.expires_at,
            created_at=invitation.created_at,
            accepted_at=invitation.accepted_at,
            delivery_status="manual_link",
            invitation_token=raw_token,
            invitation_url=f"/family?invite={raw_token}",
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get(
    "/invitations",
    response_model=List[GuardianInvitationResponse],
    status_code=status.HTTP_200_OK,
    summary="List invitations issued by the current traveller or received by email",
)
def list_my_invitations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == "family":
        invitations = family_service.list_received_invitations(db, user_email=current_user.email)
        return [
            GuardianInvitationResponse(
                id=inv.id,
                traveller_id=inv.traveller_id,
                traveller_name=inv.traveller.name if inv.traveller else "Traveller",
                invitee_email=inv.invitee_email,
                status=inv.status,
                can_view_live_location=inv.can_view_live_location,
                can_view_trips=inv.can_view_trips,
                can_receive_sos=inv.can_receive_sos,
                expires_at=inv.expires_at,
                created_at=inv.created_at,
                accepted_at=inv.accepted_at,
                delivery_status="manual_link",
                invitation_token=None,
                invitation_url=None,
            )
            for inv in invitations
        ]

    invitations = family_service.list_invitations(db, traveller_id=current_user.id)
    return [
        GuardianInvitationResponse(
            id=inv.id,
            traveller_id=inv.traveller_id,
            traveller_name=current_user.name,
            invitee_email=inv.invitee_email,
            status=inv.status,
            can_view_live_location=inv.can_view_live_location,
            can_view_trips=inv.can_view_trips,
            can_receive_sos=inv.can_receive_sos,
            expires_at=inv.expires_at,
            created_at=inv.created_at,
            accepted_at=inv.accepted_at,
            delivery_status="manual_link",
            invitation_token=None,
            invitation_url=None,
        )
        for inv in invitations
    ]


@router.post(
    "/invitations/{invitation_id}/revoke",
    response_model=GuardianInvitationResponse,
    status_code=status.HTTP_200_OK,
    summary="Revoke an outstanding guardian invitation",
)
def revoke_invitation(
    invitation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        invitation = family_service.revoke_invitation(
            db=db, traveller_id=current_user.id, invitation_id=invitation_id
        )
        return GuardianInvitationResponse(
            id=invitation.id,
            traveller_id=invitation.traveller_id,
            traveller_name=current_user.name,
            invitee_email=invitation.invitee_email,
            status=invitation.status,
            can_view_live_location=invitation.can_view_live_location,
            can_view_trips=invitation.can_view_trips,
            can_receive_sos=invitation.can_receive_sos,
            expires_at=invitation.expires_at,
            created_at=invitation.created_at,
            accepted_at=invitation.accepted_at,
            delivery_status="manual_link",
            invitation_token=None,
            invitation_url=None,
        )
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post(
    "/invitations/accept",
    response_model=GuardianRelationshipResponse,
    status_code=status.HTTP_200_OK,
    summary="Accept a guardian invitation using the cryptographic token",
)
def accept_invitation(
    payload: GuardianInvitationAccept,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        rel = family_service.accept_invitation(
            db=db, guardian=current_user, raw_token=payload.token
        )
        refreshed_token = create_access_token(
            data={"sub": str(current_user.id), "role": current_user.role, "name": current_user.name}
        )
        return GuardianRelationshipResponse(
            id=rel.id,
            traveller_id=rel.traveller_id,
            traveller_name=rel.traveller.name if rel.traveller else "Traveller",
            traveller_email=rel.traveller.email if rel.traveller else None,
            guardian_id=rel.guardian_id,
            guardian_name=current_user.name,
            guardian_email=current_user.email,
            status=rel.status,
            can_view_live_location=rel.can_view_live_location,
            can_view_trips=rel.can_view_trips,
            can_receive_sos=rel.can_receive_sos,
            created_at=rel.created_at,
            revoked_at=rel.revoked_at,
            access_token=refreshed_token,
            guardian_role=current_user.role,
        )
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get(
    "/guardians",
    response_model=List[GuardianRelationshipResponse],
    status_code=status.HTTP_200_OK,
    summary="List active family guardians monitoring the current traveller",
)
def list_guardians(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    relationships = family_service.list_guardians(db, traveller_id=current_user.id)
    return [
        GuardianRelationshipResponse(
            id=rel.id,
            traveller_id=rel.traveller_id,
            traveller_name=current_user.name,
            traveller_email=current_user.email,
            guardian_id=rel.guardian_id,
            guardian_name=rel.guardian.name if rel.guardian else "Guardian",
            guardian_email=rel.guardian.email if rel.guardian else None,
            status=rel.status,
            can_view_live_location=rel.can_view_live_location,
            can_view_trips=rel.can_view_trips,
            can_receive_sos=rel.can_receive_sos,
            created_at=rel.created_at,
            revoked_at=rel.revoked_at,
        )
        for rel in relationships
    ]


@router.get(
    "/connected-travellers",
    response_model=List[GuardianRelationshipResponse],
    status_code=status.HTTP_200_OK,
    summary="List travellers who have connected this user as their guardian",
)
def list_connected_travellers(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    relationships = family_service.list_connected_travellers(db, guardian_id=current_user.id)
    return [
        GuardianRelationshipResponse(
            id=rel.id,
            traveller_id=rel.traveller_id,
            traveller_name=rel.traveller.name if rel.traveller else "Traveller",
            traveller_email=rel.traveller.email if rel.traveller else None,
            guardian_id=rel.guardian_id,
            guardian_name=current_user.name,
            guardian_email=current_user.email,
            status=rel.status,
            can_view_live_location=rel.can_view_live_location,
            can_view_trips=rel.can_view_trips,
            can_receive_sos=rel.can_receive_sos,
            created_at=rel.created_at,
            revoked_at=rel.revoked_at,
        )
        for rel in relationships
    ]


@router.patch(
    "/relationships/{relationship_id}",
    response_model=GuardianRelationshipResponse,
    status_code=status.HTTP_200_OK,
    summary="Update guardian sharing permissions (Traveller only)",
)
def update_relationship_permissions(
    relationship_id: uuid.UUID,
    payload: GuardianRelationshipUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        rel = family_service.update_relationship_permissions(
            db=db,
            traveller_id=current_user.id,
            relationship_id=relationship_id,
            can_view_live_location=payload.can_view_live_location,
            can_view_trips=payload.can_view_trips,
            can_receive_sos=payload.can_receive_sos,
        )
        return GuardianRelationshipResponse(
            id=rel.id,
            traveller_id=rel.traveller_id,
            traveller_name=current_user.name,
            traveller_email=current_user.email,
            guardian_id=rel.guardian_id,
            guardian_name=rel.guardian.name if rel.guardian else "Guardian",
            guardian_email=rel.guardian.email if rel.guardian else None,
            status=rel.status,
            can_view_live_location=rel.can_view_live_location,
            can_view_trips=rel.can_view_trips,
            can_receive_sos=rel.can_receive_sos,
            created_at=rel.created_at,
            revoked_at=rel.revoked_at,
        )
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.delete(
    "/relationships/{relationship_id}",
    response_model=GuardianRelationshipResponse,
    status_code=status.HTTP_200_OK,
    summary="Revoke an active guardian relationship",
)
def revoke_relationship(
    relationship_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        rel = family_service.revoke_relationship(
            db=db, user_id=current_user.id, relationship_id=relationship_id
        )
        return GuardianRelationshipResponse(
            id=rel.id,
            traveller_id=rel.traveller_id,
            traveller_name=rel.traveller.name if rel.traveller else "Traveller",
            guardian_id=rel.guardian_id,
            guardian_name=rel.guardian.name if rel.guardian else "Guardian",
            status=rel.status,
            can_view_live_location=rel.can_view_live_location,
            can_view_trips=rel.can_view_trips,
            can_receive_sos=rel.can_receive_sos,
            created_at=rel.created_at,
            revoked_at=rel.revoked_at,
        )
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))


@router.get(
    "/shared-trips",
    response_model=List[FamilySharedTripSummary],
    status_code=status.HTTP_200_OK,
    summary="List active shared trips of travellers connected to this guardian",
)
def get_family_shared_trips(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return family_service.get_shared_trips(db, guardian_id=current_user.id)


@router.get(
    "/shared-trips/{trip_id}",
    response_model=TripResponse,
    status_code=status.HTTP_200_OK,
    summary="Get full trip detail of an authorized shared trip",
)
def get_family_shared_trip_detail(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        trip, rel = family_service.get_shared_trip_detail(
            db=db, guardian_id=current_user.id, trip_id=trip_id
        )
        resp = format_trip_response(trip)
        if not rel.can_view_live_location:
            resp.last_lat = None
            resp.last_lng = None
            resp.recent_locations = []
        return resp
    except LookupError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))


@router.get(
    "/alerts",
    response_model=List[FamilySafetyAlertResponse],
    status_code=status.HTTP_200_OK,
    summary="List authorized SOS and route deviation alerts for connected travellers",
)
def get_family_safety_alerts(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return family_service.get_safety_alerts(db, guardian_id=current_user.id)
