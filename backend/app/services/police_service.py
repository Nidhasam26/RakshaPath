import uuid
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from sqlalchemy import func, or_

from app.models.police import PoliceIncident, PoliceIncidentEvent
from app.models.user import User
from app.models.trip import Trip
from app.models.sos import SOSAlert
from app.models.live_share import LiveLocationShare
from app.schemas.police import (
    PoliceStatusUpdate,
    PoliceAnalyticsResponse,
    TravellerSafetyOverviewResponse,
    TravellerSafetyOverviewItem,
    PoliceIncidentReportResponse,
)
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


class PoliceService:
    """Core domain service for police dispatch, incident management, investigation timeline, and analytics."""

    def record_timeline_event(
        self,
        db: Session,
        incident_id: uuid.UUID,
        event_type: str,
        actor_name: Optional[str] = None,
        details: Optional[str] = None,
        timestamp: Optional[datetime] = None,
    ) -> PoliceIncidentEvent:
        """Records an immutable chronological event in the incident audit trail."""
        event = PoliceIncidentEvent(
            id=uuid.uuid4(),
            incident_id=incident_id,
            event_type=event_type,
            actor_name=actor_name,
            details=details,
            created_at=timestamp or datetime.now(timezone.utc),
        )
        db.add(event)
        return event

    def _enrich_incident(self, incident: PoliceIncident) -> PoliceIncident:
        """Attaches associated traveller contact info to incident."""
        if incident and incident.user:
            setattr(incident, "traveller_name", incident.user.name)
            setattr(incident, "traveller_email", incident.user.email)
        elif incident:
            setattr(incident, "traveller_name", "Anonymous Traveller")
            setattr(incident, "traveller_email", None)
        return incident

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
            if status.lower() == "open":
                query = query.filter(PoliceIncident.status != "resolved")
            else:
                query = query.filter(PoliceIncident.status == status)
        if severity:
            query = query.filter(PoliceIncident.severity == severity)

        incidents = query.order_by(PoliceIncident.created_at.desc()).offset(offset).limit(limit).all()
        for inc in incidents:
            self._enrich_incident(inc)
        return incidents

    def get_incident_by_id(self, db: Session, incident_id: uuid.UUID) -> Optional[PoliceIncident]:
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if incident:
            self._enrich_incident(incident)
        return incident

    def update_incident_status(
        self,
        db: Session,
        incident_id: uuid.UUID,
        status_update: PoliceStatusUpdate,
    ) -> PoliceIncident:
        """Updates status of an incident and adds an event to the chronological timeline."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        prev_status = incident.status
        incident.status = status_update.status
        incident.updated_at = now_utc

        actor = status_update.assigned_officer or "Police Operator"
        if status_update.dispatched_unit:
            incident.dispatched_unit = status_update.dispatched_unit
        if status_update.assigned_officer:
            incident.assigned_officer = status_update.assigned_officer
            if not incident.assigned_at:
                incident.assigned_at = now_utc

        if status_update.status == "acknowledged":
            if not incident.acknowledged_at:
                incident.acknowledged_at = now_utc
            self.record_timeline_event(db, incident.id, "acknowledged", actor, "Incident acknowledged by operator", now_utc)
        elif status_update.status in ("in_progress", "dispatched"):
            if not incident.dispatched_at:
                incident.dispatched_at = now_utc
            self.record_timeline_event(db, incident.id, "assigned", actor, f"Dispatched/Assigned to {incident.dispatched_unit or actor}", now_utc)
        elif status_update.status == "under_investigation":
            if not incident.investigated_at:
                incident.investigated_at = now_utc
            self.record_timeline_event(db, incident.id, "investigation_started", actor, status_update.notes or "Investigation initiated", now_utc)
        elif status_update.status == "resolved":
            incident.resolved_at = now_utc
            self.record_timeline_event(db, incident.id, "resolved", actor, status_update.notes or "Incident resolved", now_utc)
        elif status_update.status == "reopened":
            incident.reopened_at = now_utc
            self.record_timeline_event(db, incident.id, "reopened", actor, status_update.notes or "Incident reopened", now_utc)
        else:
            self.record_timeline_event(db, incident.id, "status_changed", actor, f"Status changed from {prev_status} to {incident.status}", now_utc)

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        # Broadcast live update
        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "dispatched_unit": incident.dispatched_unit,
            "assigned_officer": incident.assigned_officer,
            "simulated": incident.simulated,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        if incident.user_id:
            ws_manager.broadcast_sync(channel="user", target_id=incident.user_id, event="police_incident_updated", data=event_payload)
        if incident.trip_id:
            ws_manager.broadcast_sync(channel="trip", target_id=incident.trip_id, event="police_incident_updated", data=event_payload)

        return incident

    def acknowledge_incident(
        self,
        db: Session,
        incident_id: uuid.UUID,
        acknowledged_by: Optional[str] = None,
    ) -> PoliceIncident:
        """Explicitly acknowledges an incident with actor details and audit timeline entry."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = "acknowledged"
        incident.acknowledged_at = now_utc
        if acknowledged_by:
            incident.acknowledged_by = acknowledged_by
        incident.updated_at = now_utc

        self.record_timeline_event(
            db,
            incident.id,
            "acknowledged",
            incident.acknowledged_by or "Operator",
            "Incident verified and acknowledged by operator",
            now_utc,
        )

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "acknowledged_by": incident.acknowledged_by,
            "acknowledged_at": incident.acknowledged_at.isoformat() if incident.acknowledged_at else None,
            "simulated": incident.simulated,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        if incident.user_id:
            ws_manager.broadcast_sync(channel="user", target_id=incident.user_id, event="police_incident_updated", data=event_payload)
        if incident.trip_id:
            ws_manager.broadcast_sync(channel="trip", target_id=incident.trip_id, event="police_incident_updated", data=event_payload)

        return incident

    def assign_incident(
        self,
        db: Session,
        incident_id: uuid.UUID,
        assigned_officer: str,
    ) -> PoliceIncident:
        """Assigns an incident to an officer and transitions status to in_progress."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = "in_progress"
        incident.assigned_officer = assigned_officer
        incident.dispatched_unit = assigned_officer
        incident.assigned_at = now_utc
        if not incident.dispatched_at:
            incident.dispatched_at = now_utc
        incident.updated_at = now_utc

        self.record_timeline_event(
            db,
            incident.id,
            "assigned",
            assigned_officer,
            f"Assigned to responding officer/unit: {assigned_officer}",
            now_utc,
        )

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "assigned_officer": incident.assigned_officer,
            "assigned_at": incident.assigned_at.isoformat() if incident.assigned_at else None,
            "simulated": incident.simulated,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        if incident.user_id:
            ws_manager.broadcast_sync(channel="user", target_id=incident.user_id, event="police_incident_updated", data=event_payload)
        if incident.trip_id:
            ws_manager.broadcast_sync(channel="trip", target_id=incident.trip_id, event="police_incident_updated", data=event_payload)

        return incident

    def investigate_incident(
        self,
        db: Session,
        incident_id: uuid.UUID,
        investigation_notes: str,
        assigned_officer: Optional[str] = None,
    ) -> PoliceIncident:
        """Records investigation notes and marks incident status as under_investigation."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = "under_investigation"
        incident.investigation_notes = investigation_notes
        incident.investigated_at = now_utc
        if assigned_officer:
            incident.assigned_officer = assigned_officer
            if not incident.assigned_at:
                incident.assigned_at = now_utc
        incident.updated_at = now_utc

        actor = assigned_officer or incident.assigned_officer or "Investigating Officer"
        self.record_timeline_event(
            db,
            incident.id,
            "investigation_started",
            actor,
            investigation_notes,
            now_utc,
        )

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "assigned_officer": incident.assigned_officer,
            "investigation_notes": incident.investigation_notes,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        return incident

    def resolve_incident(
        self,
        db: Session,
        incident_id: uuid.UUID,
        resolution_notes: str,
        resolved_by: Optional[str] = None,
    ) -> PoliceIncident:
        """Resolves an incident with resolution notes and completion timestamp."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = "resolved"
        incident.resolution_notes = resolution_notes
        incident.resolved_at = now_utc
        if resolved_by:
            incident.resolved_by = resolved_by
        incident.updated_at = now_utc

        actor = resolved_by or incident.assigned_officer or "Resolving Officer"
        self.record_timeline_event(
            db,
            incident.id,
            "resolved",
            actor,
            f"Incident resolved: {resolution_notes}",
            now_utc,
        )

        # If linked to an open SOS, mark SOS closed
        if incident.sos_id:
            sos = db.query(SOSAlert).filter(SOSAlert.id == incident.sos_id).first()
            if sos and sos.status not in ("closed", "cancelled"):
                sos.status = "closed"
                sos.closed_at = now_utc
                sos.acknowledged_by = actor

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "resolved_at": incident.resolved_at.isoformat() if incident.resolved_at else None,
            "resolution_notes": incident.resolution_notes,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        if incident.user_id:
            ws_manager.broadcast_sync(channel="user", target_id=incident.user_id, event="police_incident_updated", data=event_payload)

        return incident

    def reopen_incident(
        self,
        db: Session,
        incident_id: uuid.UUID,
        reopen_reason: str,
        reopened_by: Optional[str] = None,
    ) -> PoliceIncident:
        """Reopens a previously resolved incident."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            raise ValueError("Incident not found.")

        now_utc = datetime.now(timezone.utc)
        incident.status = "reopened"
        incident.reopened_at = now_utc
        if reopened_by:
            incident.reopened_by = reopened_by
        incident.updated_at = now_utc

        actor = reopened_by or "Supervising Officer"
        self.record_timeline_event(
            db,
            incident.id,
            "reopened",
            actor,
            f"Incident reopened: {reopen_reason}",
            now_utc,
        )

        db.commit()
        db.refresh(incident)
        self._enrich_incident(incident)

        event_payload = {
            "id": str(incident.id),
            "incident_number": incident.incident_number,
            "status": incident.status,
            "reopened_at": incident.reopened_at.isoformat() if incident.reopened_at else None,
            "updated_at": incident.updated_at.isoformat(),
        }
        ws_manager.broadcast_sync(channel="police", target_id=None, event="incident_updated", data=event_payload)
        return incident

    def get_incident_report(self, db: Session, incident_id: uuid.UUID) -> Optional[PoliceIncidentReportResponse]:
        """Builds a comprehensive incident resolution and audit report."""
        incident = db.query(PoliceIncident).filter(PoliceIncident.id == incident_id).first()
        if not incident:
            return None

        self._enrich_incident(incident)
        duration_minutes = None
        if incident.resolved_at and incident.created_at:
            r_at = incident.resolved_at.replace(tzinfo=timezone.utc) if incident.resolved_at.tzinfo is None else incident.resolved_at
            c_at = incident.created_at.replace(tzinfo=timezone.utc) if incident.created_at.tzinfo is None else incident.created_at
            duration_minutes = round((r_at - c_at).total_seconds() / 60.0, 1)

        is_loc_available = not (incident.lat == 0.0 and incident.lng == 0.0)
        loc_dict = {
            "available": is_loc_available,
            "lat": incident.lat if is_loc_available else None,
            "lng": incident.lng if is_loc_available else None,
            "description": "GPS coordinates recorded" if is_loc_available else "Location unavailable (GPS denied or absent)",
        }

        return PoliceIncidentReportResponse(
            incident_id=incident.id,
            incident_number=incident.incident_number,
            incident_type=incident.incident_type or "sos",
            severity=incident.severity,
            status=incident.status,
            description=incident.description,
            traveller_name=getattr(incident, "traveller_name", None),
            traveller_email=getattr(incident, "traveller_email", None),
            location=loc_dict,
            reported_at=incident.created_at,
            acknowledged_at=incident.acknowledged_at,
            acknowledged_by=incident.acknowledged_by,
            assigned_officer=incident.assigned_officer,
            assigned_at=incident.assigned_at,
            investigated_at=incident.investigated_at,
            investigation_notes=incident.investigation_notes,
            resolved_at=incident.resolved_at,
            resolved_by=incident.resolved_by,
            resolution_notes=incident.resolution_notes,
            duration_to_resolve_minutes=duration_minutes,
            timeline=incident.events or [],
        )

    def get_traveller_safety_overview(self, db: Session) -> TravellerSafetyOverviewResponse:
        """
        Computes accurate platform-wide safety statistics and traveller safety roster.
        Explicitly tracks: Total Travellers, Active Journeys, Active SOS Alerts,
        Open Incidents, Resolved Incidents, and Active Live Location Shares.
        """
        now_utc = datetime.now(timezone.utc)

        # 1. Total registered travellers (role="user")
        travellers = db.query(User).filter(User.role == "user").all()
        total_travellers = len(travellers)

        # 2. Active journeys
        active_journeys = db.query(Trip).filter(Trip.status == "active").count()

        # 3. Active SOS alerts (not cancelled or closed)
        active_sos_alerts = db.query(SOSAlert).filter(
            SOSAlert.status.in_(["prepared", "queued", "sent", "delivery_confirmed", "new", "acknowledged"])
        ).all()
        active_sos_count = len(active_sos_alerts)
        active_sos_user_ids = {sos.user_id for sos in active_sos_alerts}

        # 4. Open and resolved police incidents
        open_incidents = db.query(PoliceIncident).filter(PoliceIncident.status != "resolved").all()
        open_count = len(open_incidents)
        resolved_count = db.query(PoliceIncident).filter(PoliceIncident.status == "resolved").count()
        open_incident_by_user = {inc.user_id: inc for inc in open_incidents if inc.user_id}

        # 5. Active live location shares
        active_shares = db.query(LiveLocationShare).filter(
            LiveLocationShare.is_revoked == False,
            LiveLocationShare.expires_at > now_utc,
        ).all()
        active_shares_count = len(active_shares)
        active_shares_by_user = {s.user_id: s for s in active_shares}

        # 6. Active trips by user
        active_trips = db.query(Trip).filter(Trip.status == "active").all()
        active_trips_by_user = {t.user_id: t for t in active_trips}

        # 7. Construct explicit safety status per traveller
        roster: List[TravellerSafetyOverviewItem] = []
        for u in travellers:
            has_sos = u.id in active_sos_user_ids
            open_inc = open_incident_by_user.get(u.id)
            has_trip = u.id in active_trips_by_user
            live_share = active_shares_by_user.get(u.id)
            has_share = live_share is not None

            # Explicit status hierarchy
            if has_sos:
                status_str = "SOS Active"
            elif open_inc:
                status_str = "Incident Open"
            elif has_share:
                status_str = "Location Sharing Active"
            elif not has_trip and not has_share:
                status_str = "No Active Alert"
            else:
                status_str = "No Active Alert"

            last_lat = None
            last_lng = None
            last_ts = None

            if live_share and live_share.current_lat is not None:
                last_lat = live_share.current_lat
                last_lng = live_share.current_lng
                last_ts = live_share.last_updated_at or live_share.created_at
            elif has_trip:
                trip = active_trips_by_user[u.id]
                last_lat = getattr(trip, "last_lat", None) or getattr(trip, "current_lat", None)
                last_lng = getattr(trip, "last_lng", None) or getattr(trip, "current_lng", None)
                last_ts = getattr(trip, "last_seen_at", None) or getattr(trip, "updated_at", None) or trip.created_at

            if (last_lat == 0.0 and last_lng == 0.0) or (has_sos and not last_lat):
                if status_str not in ("SOS Active", "Incident Open"):
                    status_str = "Location Unavailable"

            roster.append(
                TravellerSafetyOverviewItem(
                    user_id=u.id,
                    name=u.name,
                    email=u.email,
                    status=status_str,
                    has_active_sos=has_sos,
                    has_open_incident=open_inc is not None,
                    has_active_trip=has_trip,
                    has_live_share=has_share,
                    active_incident_number=open_inc.incident_number if open_inc else None,
                    last_known_lat=last_lat,
                    last_known_lng=last_lng,
                    last_updated_at=last_ts,
                )
            )

        return TravellerSafetyOverviewResponse(
            total_registered_travellers=total_travellers,
            active_journeys=active_journeys,
            active_sos_incidents=active_sos_count,
            open_incidents=open_count,
            resolved_incidents=resolved_count,
            active_location_shares=active_shares_count,
            traveller_safety_list=roster,
        )

    def get_analytics(self, db: Session) -> PoliceAnalyticsResponse:
        """Computes aggregate analytics: total, active, resolved, counts by severity, counts by status, response times."""
        incidents = db.query(PoliceIncident).all()
        total = len(incidents)
        resolved_count = sum(1 for i in incidents if i.status == "resolved")
        active_count = total - resolved_count

        by_severity: Dict[str, int] = {"low": 0, "medium": 0, "high": 0, "critical": 0}
        by_status: Dict[str, int] = {
            "new": 0,
            "open": 0,
            "acknowledged": 0,
            "in_progress": 0,
            "under_investigation": 0,
            "dispatched": 0,
            "resolved": 0,
            "reopened": 0,
        }

        response_times_minutes = []

        for inc in incidents:
            if inc.severity in by_severity:
                by_severity[inc.severity] += 1
            if inc.status in by_status:
                by_status[inc.status] += 1

            # Response time from creation to dispatch or resolution
            end_time = inc.dispatched_at or inc.resolved_at
            if end_time and inc.created_at:
                e_utc = end_time.replace(tzinfo=timezone.utc) if end_time.tzinfo is None else end_time
                c_utc = inc.created_at.replace(tzinfo=timezone.utc) if inc.created_at.tzinfo is None else inc.created_at
                diff = (e_utc - c_utc).total_seconds() / 60.0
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
