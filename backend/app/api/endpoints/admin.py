from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_db, require_role
from app.models.user import User
from app.services.hazard_service import hazard_service
from app.schemas.hazard import IngestSummaryResponse

router = APIRouter(prefix="/admin", tags=["Admin"])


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
    """
    Triggers hazard ingestion immediately from all configured live connectors (or a specified source).
    Requires an authenticated user with the 'admin' role.
    Returns counts per source (fetched, saved, status, error).
    """
    sources = [source] if source else None
    # Use a fresh session per run so long-running ingestion runs never reuse or pollute the request session
    summary = hazard_service.ingest_all(db=None, bbox=bbox, sources=sources)
    return summary
