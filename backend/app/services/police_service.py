import uuid
import logging
from datetime import datetime, timezone
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models.police import PoliceIncident
from app.schemas.police import PoliceStatusUpdate, PoliceAnalyticsResponse
from app.services.police_ws import police_ws_manager

logger = logging.getLogger(__name__)


class PoliceService:
    """Core domain service for police dispatch, incident management, and analytics."""

    def get_incidents(
        self,
        db: Session,
        status: Optional[str] = None,
        severity: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> List[PoliceIncident]:
        """Queries incidents with optional status and severity filters."""
        query = db.query(PoliceIncident)
        if status:
            query = query.filter(PoliceIncident.status == status)
        if severity:
            query = query.filter(PoliceIncident.severity == severity)
        return query.order_by(PoliceIncident.created_at.desc()).offset(offset).limit(limit).all()

    def get_incident_by_id(self, db: Session, incident_id: uuid.UUID) -> Optional[PoliceIncident]:
        return db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()

    def update_incident_status(
        self,
        db: Session,
        incident_id: uuid.UUID,
        status_update: PoliceStatusUpdate,
    ) -> PoliceIncident:
        """
        Updates status of an incident (new, acknowledged, dispatched, resolved).
        Broadcasts status update to connected WebSocket operators.
        """
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = status_update.status
        incident.updated_at = now_utc

        if status_update.status == "dispatched":
            incident.dispatched_unit = status_update.dispatched_unit or "PCR-Unit-1"
            incident.dispatched_at = now_utc
        elif status_update.status == "resolved":
            incident.resolved_at = now_utc

        db.commit()
        db.refresh(incident)

        # Broadcast live update
        police_ws_manager.broadcast_sync({
            "event": "incident_updated",
            "data": {
                "id": str(incident.id),
                "incident_number": incident.incident_number,
                "status": incident.status,
                "dispatched_unit": incident.dispatched_unit,
                "simulated": incident.simulated,
                "updated_at": incident.updated_at.isoformat(),
            },
        })

        return incident

    def get_analytics(self, db: Session) -> PoliceAnalyticsResponse:
        """Computes aggregate analytics: total, active, resolved, counts by severity, counts by status, response times."""
        incidents = db.query(PoliceIncident).all()
        total = len(incidents)
        resolved_count = sum(1 for i in incidents if i.status == "resolved")
        active_count = total - resolved_count

        by_severity: Dict[str, int] = {"low": 0, "medium": 0, "high": 0, "critical": 0}
        by_status: Dict[str, int] = {"new": 0, "acknowledged": 0, "dispatched": 0, "resolved": 0}

        response_times_minutes = []

        for inc in incidents:
            if inc.severity in by_severity:
                by_severity[inc.severity] += 1
            if inc.status in by_status:
                by_status[inc.status] += 1

            # Response time from creation to dispatch or resolution
            end_time = inc.dispatched_at or inc.resolved_at
            if end_time and inc.created_at:
                diff = (end_time - inc.created_at).total_seconds() / 60.0
                if diff >= 0:
                    response_times_minutes.append(diff)

        avg_resp = (
            round(sum(response_times_minutes) / len(response_times_minutes), 2)
            if response_times_minutes
            else 0.0
        )

        return PoliceAnalyticsResponse(
            total_incidents=total,
            active_incidents=active_count,
            resolved_incidents=resolved_count,
            by_severity=by_severity,
            by_status=by_status,
            average_response_time_minutes=avg_resp,
        )


police_service = PoliceService()
