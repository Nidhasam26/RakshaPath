import uuid
from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, status, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session
from geoalchemy2.shape import to_shape
from shapely.geometry import mapping

from app.core.deps import get_db, get_current_user
from app.core.security import decode_access_token
from app.models.user import User
from app.schemas.hazard import GeoJSONGeometry
from app.schemas.trip import (
    TripCreate,
    TripResponse,
    TripLocationCreate,
    TripLocationResponse,
    LocationUpdateResponse,
    TripShareResponse,
)
from app.services.trip_service import trip_service
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/trips", tags=["Trips"])


def format_trip_response(t) -> TripResponse:
    """Helper to convert Trip ORM model to TripResponse schema with GeoJSON route."""
    shapely_geom = to_shape(t.route)
    geom_dict = mapping(shapely_geom)
    route_geom = GeoJSONGeometry(**geom_dict)

    locations_list = []
    if hasattr(t, "locations") and t.locations:
        locations_list = [
            TripLocationResponse(
                id=loc.id,
                trip_id=loc.trip_id,
                lat=loc.lat,
                lng=loc.lng,
                speed_mps=loc.speed_mps,
                recorded_at=loc.recorded_at,
            )
            for loc in t.locations[:20]  # recent 20
        ]

    return TripResponse(
        id=t.id,
        user_id=t.user_id,
        status=t.status,
        route=route_geom,
        started_at=t.started_at,
        ended_at=t.ended_at,
        last_seen_at=t.last_seen_at,
        last_lat=t.last_lat,
        last_lng=t.last_lng,
        destination_lat=t.destination_lat,
        destination_lng=t.destination_lng,
        destination_name=t.destination_name,
        recent_locations=locations_list,
    )


@router.post("", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
def start_trip(
    trip_in: TripCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Start a new trip with a chosen route and destination."""
    if current_user.role in ("family", "police", "operator"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Traveller accounts can create and manage personal trips.",
        )
    try:
        trip = trip_service.create_trip(db=db, user_id=current_user.id, trip_in=trip_in)
        return format_trip_response(trip)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("", response_model=List[TripResponse], status_code=status.HTTP_200_OK)
def get_trip_history(
    status_filter: Optional[str] = Query(None, alias="status", description="Filter by status (active, completed, paused, cancelled)"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieve trip history for the authenticated user."""
    trips = trip_service.get_user_trips(db=db, user_id=current_user.id, status=status_filter)
    return [format_trip_response(t) for t in trips]


@router.get("/{trip_id}", response_model=TripResponse, status_code=status.HTTP_200_OK)
def get_trip_details(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieve full details of a specific trip."""
    trip = trip_service.get_trip_detail(db=db, trip_id=trip_id, user_id=current_user.id)
    if not trip:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip not found.")
    return format_trip_response(trip)


@router.post("/{trip_id}/locations", response_model=LocationUpdateResponse, status_code=status.HTTP_200_OK)
def send_location_update(
    trip_id: uuid.UUID,
    loc_in: TripLocationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Stream a live GPS update for an active trip.
    Detects route deviation (>200m), missed updates (>180s, notice only),
    and warns of active hazards ~5km ahead along the route.
    """
    try:
        return trip_service.record_location_update(
            db=db,
            trip_id=trip_id,
            user_id=current_user.id,
            lat=loc_in.lat,
            lng=loc_in.lng,
            speed_mps=loc_in.speed_mps,
            recorded_at=loc_in.recorded_at,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/{trip_id}/pause", response_model=TripResponse, status_code=status.HTTP_200_OK)
def pause_trip(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Pause an active trip."""
    try:
        trip = trip_service.pause_trip(db=db, trip_id=trip_id, user_id=current_user.id)
        return format_trip_response(trip)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/{trip_id}/resume", response_model=TripResponse, status_code=status.HTTP_200_OK)
def resume_trip(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Resume a paused trip."""
    try:
        trip = trip_service.resume_trip(db=db, trip_id=trip_id, user_id=current_user.id)
        return format_trip_response(trip)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/{trip_id}/end", response_model=TripResponse, status_code=status.HTTP_200_OK)
def end_trip(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a trip as completed."""
    try:
        trip = trip_service.end_trip(db=db, trip_id=trip_id, user_id=current_user.id)
        return format_trip_response(trip)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.post("/{trip_id}/share", response_model=TripShareResponse, status_code=status.HTTP_200_OK)
def share_trip(
    trip_id: uuid.UUID,
    expires_in_hours: int = Query(24, ge=1, le=168, description="Link validity in hours (1-168)"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Generate a private expiring link token for real-time trip sharing."""
    try:
        return trip_service.create_share_link(
            db=db,
            trip_id=trip_id,
            user_id=current_user.id,
            expires_in_hours=expires_in_hours,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))


@router.delete("/{trip_id}/share", status_code=status.HTTP_204_NO_CONTENT)
def revoke_trip_share(
    trip_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Revoke an active trip share link."""
    try:
        trip_service.revoke_share_link(db=db, trip_id=trip_id, user_id=current_user.id)
        return None
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
