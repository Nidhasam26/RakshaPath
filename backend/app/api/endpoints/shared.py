from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_db
from app.schemas.trip import SharedTripPublicResponse
from app.services.trip_service import trip_service

router = APIRouter(prefix="/shared", tags=["Trip Sharing"])


@router.get("/{token}", response_model=SharedTripPublicResponse, status_code=status.HTTP_200_OK)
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
