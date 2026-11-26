from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_db
from app.schemas.route import RouteRequest, RouteResponse
from app.services.route_service import route_service, RouteConfigurationError

router = APIRouter(prefix="/route", tags=["Routing"])


@router.post("", response_model=RouteResponse, status_code=status.HTTP_200_OK)
def calculate_safe_routes(
    request: RouteRequest,
    db: Session = Depends(get_db),
):
    """
    Compute up to 3 alternative routes between origin and destination using OpenRouteService.
    Each route includes PostGIS-detected hazards within 200m, an estimated 0-10 safety score,
    and a clear recommendation.
    """
    try:
        return route_service.plan_routes(db=db, request=request)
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
