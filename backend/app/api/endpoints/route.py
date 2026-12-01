from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_db
from app.schemas.route import RouteRequest
from app.schemas.route_enhanced import EnhancedRouteResponse, GeocodeSearchResponse
from app.services.route_service import route_service, RouteConfigurationError
from app.services.geocoding_service import geocoding_service

router = APIRouter(prefix="/route", tags=["Routing"])


@router.get("/geocode", response_model=GeocodeSearchResponse, status_code=status.HTTP_200_OK)
def geocode_search(
    q: str = Query(..., min_length=2, description="Place, city, village, landmark or address query"),
    limit: int = Query(7, ge=1, le=20, description="Maximum number of search results to return"),
):
    """
    Universal location search and autocomplete backed by OpenStreetMap Nominatim.
    Converts city names, towns, landmarks, and addresses into precise latitude and longitude.
    """
    try:
        return geocoding_service.search_locations(query=q, limit=limit)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Location geocoding failed: {str(exc)}",
        )


@router.post("", response_model=EnhancedRouteResponse, status_code=status.HTTP_200_OK)
def calculate_safe_routes(
    request: RouteRequest,
    fallback: Optional[bool] = Query(None, description="Force fallback routing"),
    db: Session = Depends(get_db),
):
    """
    Compute road-following alternative routes between any valid origin and destination.
    Includes:
    - Real road network geometry (OSRM / OpenRouteService)
    - PostGIS corridor hazard analysis
    - Multi-point weather intelligence timeline along the route
    - Transparent Estimated Safety Score (0.0 to 10.0) with detailed reasons
    - Step-by-step navigation instructions and major transit towns
    """
    try:
        effective_fallback = bool(request.allow_fallback or fallback)
        return route_service.plan_routes(db=db, request=request, allow_fallback=effective_fallback)
    except RouteConfigurationError as e:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(e),
        )
    except RuntimeError as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(e),
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Route planning failed: {str(e)}",
        )
