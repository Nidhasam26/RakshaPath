from fastapi import APIRouter, Query, HTTPException, status
from app.schemas.places import NearbyPlacesResponse
from app.services.places_service import places_service, PlacesServiceUnavailableError

router = APIRouter(prefix="/places", tags=["Nearby Places"])


@router.get(
    "/nearby",
    response_model=NearbyPlacesResponse,
    status_code=status.HTTP_200_OK,
    summary="Find nearby verified safe places (hospital, police, pharmacy) via OpenStreetMap Overpass",
)
def get_nearby_places(
    lat: float = Query(..., ge=-90.0, le=90.0, description="Latitude of user/location"),
    lng: float = Query(..., ge=-180.0, le=180.0, description="Longitude of user/location"),
    type: str = Query(..., pattern="^(hospital|police|pharmacy)$", description="Type of safe place: hospital, police, or pharmacy"),
    radius: int = Query(3000, ge=100, le=10000, description="Search radius in meters (100 - 10000, default 3000)"),
):
    """
    Discovers nearby hospitals, police stations, and pharmacies using OpenStreetMap (Overpass).
    - Results are cached in Redis (if configured) or in-memory.
    - Never claims a place is open unless confirmed by source data (e.g. '24/7').
    - Returns a clear HTTP 503 error if the OpenStreetMap Overpass service is down.
    """
    try:
        return places_service.fetch_nearby(lat=lat, lng=lng, place_type=type, radius=radius)
    except PlacesServiceUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )
