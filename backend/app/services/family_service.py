import uuid
import secrets
import hashlib
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from sqlalchemy.orm import Session
from sqlalchemy import or_

from app.models.family import GuardianInvitation, GuardianRelationship
from app.models.user import User
from app.models.trip import Trip
from app.models.sos import SOSAlert

LIVE_LOCATION_THRESHOLD_SECONDS = 180


class FamilyService:
    @staticmethod
    def hash_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.strip().encode()).hexdigest()

    def create_invitation(
        self,
        db: Session,
        traveller: User,
        invitee_email: str,
        duration_days: int = 7,
        can_view_live_location: bool = True,
        can_view_trips: bool = True,
        can_receive_sos: bool = True,
    ) -> Tuple[GuardianInvitation, str]:
        email = invitee_email.strip().lower()
        now = datetime.now(timezone.utc)

        if traveller.email and traveller.email.strip().lower() == email:
            raise ValueError("You cannot invite yourself as a family guardian.")

        # Check if invitee already has an active guardian relationship with this traveller
        existing_user = db.query(User).filter(User.email == email).first()
        if existing_user:
            active_rel = (
                db.query(GuardianRelationship)
                .filter(
                    GuardianRelationship.traveller_id == traveller.id,
                    GuardianRelationship.guardian_id == existing_user.id,
                    GuardianRelationship.status == "active",
                )
                .first()
            )
            if active_rel:
                raise ValueError("This family member is already an active guardian for your account.")

        # Auto-expire any lapsed pending invitations, then enforce duplicate prevention
        pending_list = (
            db.query(GuardianInvitation)
            .filter(
                GuardianInvitation.traveller_id == traveller.id,
                GuardianInvitation.invitee_email == email,
                GuardianInvitation.status == "pending",
            )
            .all()
        )
        for inv in pending_list:
            if inv.expires_at < now:
                inv.status = "expired"
            else:
                db.flush()
                raise ValueError(
                    "A pending invitation already exists for this email address. Revoke it first if you wish to issue a new one."
                )

        raw_token = secrets.token_urlsafe(32)
        token_hash = self.hash_token(raw_token)
        expires_at = now + timedelta(days=duration_days)

        invitation = GuardianInvitation(
            id=uuid.uuid4(),
            traveller_id=traveller.id,
            invitee_email=email,
            token_hash=token_hash,
            status="pending",
            can_view_live_location=can_view_live_location,
            can_view_trips=can_view_trips,
            can_receive_sos=can_receive_sos,
            expires_at=expires_at,
            created_at=now,
        )
        db.add(invitation)
        db.commit()
        db.refresh(invitation)
        return invitation, raw_token

    def list_invitations(self, db: Session, traveller_id: uuid.UUID) -> List[GuardianInvitation]:
        now = datetime.now(timezone.utc)
        invitations = (
            db.query(GuardianInvitation)
            .filter(GuardianInvitation.traveller_id == traveller_id)
            .order_by(GuardianInvitation.created_at.desc())
            .all()
        )
        changed = False
        for inv in invitations:
            inv_exp = inv.expires_at.replace(tzinfo=timezone.utc) if inv.expires_at.tzinfo is None else inv.expires_at
            if inv.status == "pending" and inv_exp < now:
                inv.status = "expired"
                changed = True
        if changed:
            db.commit()
        return invitations

    def list_received_invitations(self, db: Session, user_email: Optional[str]) -> List[GuardianInvitation]:
        if not user_email:
            return []
        email = user_email.strip().lower()
        now = datetime.now(timezone.utc)
        invitations = (
            db.query(GuardianInvitation)
            .filter(GuardianInvitation.invitee_email == email)
            .order_by(GuardianInvitation.created_at.desc())
            .all()
        )
        changed = False
        for inv in invitations:
            inv_exp = inv.expires_at.replace(tzinfo=timezone.utc) if inv.expires_at.tzinfo is None else inv.expires_at
            if inv.status == "pending" and inv_exp < now:
                inv.status = "expired"
                changed = True
        if changed:
            db.commit()
        return invitations

    def revoke_invitation(
        self, db: Session, traveller_id: uuid.UUID, invitation_id: uuid.UUID
    ) -> GuardianInvitation:
        invitation = (
            db.query(GuardianInvitation)
            .filter(
                GuardianInvitation.id == invitation_id,
                GuardianInvitation.traveller_id == traveller_id,
            )
            .first()
        )
        if not invitation:
            raise LookupError("Invitation not found.")
        if invitation.status == "accepted":
            raise ValueError("Accepted invitations cannot be revoked. Revoke the active guardian relationship instead.")

        invitation.status = "revoked"
        db.commit()
        db.refresh(invitation)
        return invitation

    def accept_invitation(
        self, db: Session, guardian: User, raw_token: str
    ) -> GuardianRelationship:
        token_str = str(raw_token or "").strip()
        if "://" in token_str or "invite=" in token_str or "token=" in token_str or "/" in token_str:
            import urllib.parse
            try:
                parsed = urllib.parse.urlparse(token_str if "://" in token_str else f"http://localhost/{token_str.lstrip('/')}")
                query_dict = urllib.parse.parse_qs(parsed.query)
                for param in ["invite", "token", "t", "code"]:
                    if param in query_dict and query_dict[param]:
                        token_str = query_dict[param][0].strip()
                        break
                else:
                    segments = [s for s in parsed.path.split("/") if s]
                    if segments and segments[-1] not in ["family", "invite", "accept"]:
                        token_str = segments[-1].strip()
            except Exception:
                pass

        token_hash = self.hash_token(token_str)
        invitation = (
            db.query(GuardianInvitation)
            .filter(GuardianInvitation.token_hash == token_hash)
            .first()
        )
        if not invitation:
            raise ValueError("Invalid invitation token.")

        now = datetime.now(timezone.utc)
        inv_exp = invitation.expires_at.replace(tzinfo=timezone.utc) if invitation.expires_at.tzinfo is None else invitation.expires_at
        if invitation.status == "pending" and inv_exp < now:
            invitation.status = "expired"
            db.commit()
            raise ValueError("This invitation has expired.")

        if invitation.status != "pending":
            raise ValueError(f"This invitation has already been {invitation.status}.")

        if invitation.traveller_id == guardian.id:
            raise ValueError("You cannot accept your own invitation or be your own family guardian.")

        # Enforce invitee email ownership so stolen/forwarded links cannot be accepted by unrelated accounts
        if not guardian.email or guardian.email.strip().lower() != invitation.invitee_email.lower():
            raise PermissionError(
                "This invitation was issued to a different email address and cannot be accepted by your account."
            )

        if guardian.role in ("police", "operator", "admin"):
            raise PermissionError("Operational police or admin accounts cannot accept family guardian invitations.")

        relationship = (
            db.query(GuardianRelationship)
            .filter(
                GuardianRelationship.traveller_id == invitation.traveller_id,
                GuardianRelationship.guardian_id == guardian.id,
            )
            .first()
        )

        if relationship:
            relationship.status = "active"
            relationship.revoked_at = None
            relationship.can_view_live_location = invitation.can_view_live_location
            relationship.can_view_trips = invitation.can_view_trips
            relationship.can_receive_sos = invitation.can_receive_sos
        else:
            relationship = GuardianRelationship(
                id=uuid.uuid4(),
                traveller_id=invitation.traveller_id,
                guardian_id=guardian.id,
                status="active",
                can_view_live_location=invitation.can_view_live_location,
                can_view_trips=invitation.can_view_trips,
                can_receive_sos=invitation.can_receive_sos,
                created_at=now,
            )
            db.add(relationship)

        invitation.status = "accepted"
        invitation.accepted_at = now

        if guardian.role == "user":
            guardian.role = "family"

        db.commit()
        db.refresh(relationship)
        return relationship

    def list_guardians(self, db: Session, traveller_id: uuid.UUID) -> List[GuardianRelationship]:
        return (
            db.query(GuardianRelationship)
            .filter(
                GuardianRelationship.traveller_id == traveller_id,
                GuardianRelationship.status == "active",
            )
            .order_by(GuardianRelationship.created_at.desc())
            .all()
        )

    def list_connected_travellers(self, db: Session, guardian_id: uuid.UUID) -> List[GuardianRelationship]:
        return (
            db.query(GuardianRelationship)
            .filter(
                GuardianRelationship.guardian_id == guardian_id,
                GuardianRelationship.status == "active",
            )
            .order_by(GuardianRelationship.created_at.desc())
            .all()
        )

    def update_relationship_permissions(
        self,
        db: Session,
        traveller_id: uuid.UUID,
        relationship_id: uuid.UUID,
        can_view_live_location: Optional[bool] = None,
        can_view_trips: Optional[bool] = None,
        can_receive_sos: Optional[bool] = None,
    ) -> GuardianRelationship:
        relationship = (
            db.query(GuardianRelationship)
            .filter(GuardianRelationship.id == relationship_id)
            .first()
        )
        if not relationship:
            raise LookupError("Guardian relationship not found.")
        if relationship.traveller_id != traveller_id:
            raise PermissionError("Only the traveller can modify guardian sharing permissions.")
        if relationship.status != "active":
            raise ValueError("Cannot update permissions on a revoked relationship.")

        if can_view_live_location is not None:
            relationship.can_view_live_location = can_view_live_location
        if can_view_trips is not None:
            relationship.can_view_trips = can_view_trips
        if can_receive_sos is not None:
            relationship.can_receive_sos = can_receive_sos

        db.commit()
        db.refresh(relationship)
        return relationship

    def revoke_relationship(
        self, db: Session, user_id: uuid.UUID, relationship_id: uuid.UUID
    ) -> GuardianRelationship:
        relationship = (
            db.query(GuardianRelationship)
            .filter(GuardianRelationship.id == relationship_id)
            .first()
        )
        if not relationship:
            raise LookupError("Guardian relationship not found.")
        if relationship.traveller_id != user_id and relationship.guardian_id != user_id:
            raise PermissionError("You are not authorized to revoke this relationship.")

        relationship.status = "revoked"
        relationship.revoked_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(relationship)
        return relationship

    @staticmethod
    def _extract_origin(trip: Trip) -> Tuple[Optional[float], Optional[float]]:
        try:
            from geoalchemy2.shape import to_shape
            geom = to_shape(trip.route)
            coords = list(geom.coords)
            if coords:
                return float(coords[0][1]), float(coords[0][0])
        except Exception:
            pass
        return None, None

    @staticmethod
    def _classify_location_status(trip: Trip, can_view_location: bool) -> str:
        if not can_view_location or trip.last_lat is None or trip.last_lng is None:
            return "unavailable"
        ref_time = trip.last_updated_at or trip.last_seen_at
        if trip.status == "active" and ref_time:
            ref_utc = ref_time.replace(tzinfo=timezone.utc) if ref_time.tzinfo is None else ref_time
            age_seconds = (datetime.now(timezone.utc) - ref_utc).total_seconds()
            if age_seconds <= LIVE_LOCATION_THRESHOLD_SECONDS:
                return "live"
        return "last_known"

    def get_shared_trips(self, db: Session, guardian_id: uuid.UUID) -> List[dict]:
        relationships = (
            db.query(GuardianRelationship)
            .filter(
                GuardianRelationship.guardian_id == guardian_id,
                GuardianRelationship.status == "active",
                GuardianRelationship.can_view_trips.is_(True),
            )
            .all()
        )
        if not relationships:
            return []

        rel_by_traveller = {rel.traveller_id: rel for rel in relationships}
        traveller_ids = list(rel_by_traveller.keys())

        trips = (
            db.query(Trip)
            .filter(
                Trip.user_id.in_(traveller_ids),
                Trip.status.in_(["active", "paused"]),
            )
            .order_by(Trip.started_at.desc())
            .all()
        )

        results = []
        for trip in trips:
            rel = rel_by_traveller[trip.user_id]
            traveller_name = rel.traveller.name if rel.traveller else "Connected Traveller"
            origin_lat, origin_lng = self._extract_origin(trip)

            can_loc = bool(rel.can_view_live_location)
            loc_status = self._classify_location_status(trip, can_loc)

            has_sos = False
            if rel.can_receive_sos:
                has_sos = (
                    db.query(SOSAlert)
                    .filter(
                        SOSAlert.user_id == trip.user_id,
                        SOSAlert.status.in_(["pending", "queued", "sent", "active", "triggered"]),
                    )
                    .first()
                    is not None
                )

            results.append({
                "trip_id": trip.id,
                "traveller_id": trip.user_id,
                "traveller_name": traveller_name,
                "status": trip.status,
                "started_at": trip.started_at,
                "last_seen_at": (trip.last_updated_at or trip.last_seen_at) if can_loc else None,
                "location_status": loc_status,
                "origin_lat": origin_lat,
                "origin_lng": origin_lng,
                "last_lat": trip.last_lat if can_loc else None,
                "last_lng": trip.last_lng if can_loc else None,
                "destination_name": trip.destination_name,
                "destination_lat": trip.destination_lat,
                "destination_lng": trip.destination_lng,
                "is_deviated": bool(trip.is_deviated),
                "active_sos": has_sos,
            })
        return results

    def get_shared_trip_detail(
        self, db: Session, guardian_id: uuid.UUID, trip_id: uuid.UUID
    ) -> Tuple[Trip, GuardianRelationship]:
        trip = db.query(Trip).filter(Trip.id == trip_id).first()
        if not trip:
            raise LookupError("Trip not found.")

        rel = (
            db.query(GuardianRelationship)
            .filter(
                GuardianRelationship.guardian_id == guardian_id,
                GuardianRelationship.traveller_id == trip.user_id,
                GuardianRelationship.status == "active",
                GuardianRelationship.can_view_trips.is_(True),
            )
            .first()
        )
        if not rel:
            raise PermissionError("You are not authorized to view this trip.")

        return trip, rel

    def get_safety_alerts(self, db: Session, guardian_id: uuid.UUID) -> List[dict]:
        relationships = self.list_connected_travellers(db, guardian_id)
        if not relationships:
            return []

        alerts: List[dict] = []
        for rel in relationships:
            traveller_name = rel.traveller.name if rel.traveller else "Connected Traveller"

            if rel.can_receive_sos:
                sos_rows = (
                    db.query(SOSAlert)
                    .filter(
                        SOSAlert.user_id == rel.traveller_id,
                        SOSAlert.status != "cancelled",
                    )
                    .order_by(SOSAlert.triggered_at.desc())
                    .limit(10)
                    .all()
                )
                for sos in sos_rows:
                    can_loc = bool(rel.can_view_live_location)
                    has_coords = can_loc and sos.lat is not None and sos.lng is not None
                    alerts.append({
                        "id": f"sos-{sos.id}",
                        "alert_type": "sos",
                        "traveller_id": rel.traveller_id,
                        "traveller_name": traveller_name,
                        "trip_id": sos.trip_id,
                        "status": sos.status,
                        "lat": sos.lat if has_coords else None,
                        "lng": sos.lng if has_coords else None,
                        "location_status": "last_known" if has_coords else "unavailable",
                        "created_at": sos.triggered_at,
                        "message": f"SOS emergency alert triggered by {traveller_name} (status: {sos.status}).",
                    })

            if rel.can_view_trips:
                deviated_trips = (
                    db.query(Trip)
                    .filter(
                        Trip.user_id == rel.traveller_id,
                        Trip.status.in_(["active", "paused"]),
                        Trip.is_deviated.is_(True),
                    )
                    .all()
                )
                for t in deviated_trips:
                    can_loc = bool(rel.can_view_live_location)
                    loc_status = self._classify_location_status(t, can_loc)
                    alerts.append({
                        "id": f"dev-{t.id}",
                        "alert_type": "route_deviation",
                        "traveller_id": rel.traveller_id,
                        "traveller_name": traveller_name,
                        "trip_id": t.id,
                        "status": t.status,
                        "lat": t.last_lat if can_loc else None,
                        "lng": t.last_lng if can_loc else None,
                        "location_status": loc_status,
                        "created_at": t.last_updated_at or t.last_seen_at or t.started_at,
                        "message": f"Route deviation ({round(t.deviation_meters or 0)}m) detected for {traveller_name}.",
                    })

        alerts.sort(key=lambda item: item["created_at"], reverse=True)
        return alerts


family_service = FamilyService()
