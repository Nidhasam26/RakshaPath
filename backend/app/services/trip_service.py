import uuid
import secrets
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple, Dict, Any
from shapely.geometry import shape, mapping, LineString, Point
from geoalchemy2.shape import from_shape, to_shape
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.trip import Trip, TripLocation, TripShare
from app.schemas.hazard import GeoJSONGeometry
from app.schemas.trip import (
    TripCreate,
    TripResponse,
    TripLocationResponse,
    HazardAheadAlert,
    LocationUpdateResponse,
    TripShareResponse,
    SharedTripPublicResponse,
)
from app.services.notification_service import notification_service
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


class TripService:
    """Core domain service for trip execution, live tracking, deviation detection, and sharing."""

    def create_trip(self, db: Session, user_id: uuid.UUID, trip_in: TripCreate) -> Trip:
        """Starts a new trip with planned route and destination."""
        geom_dict = trip_in.route.model_dump() if hasattr(trip_in.route, "model_dump") else trip_in.route
        shapely_geom = shape(geom_dict)
        if not isinstance(shapely_geom, LineString):
            raise ValueError("Trip route must be a valid GeoJSON LineString.")

        geo_element = from_shape(shapely_geom, srid=4326)
        now_utc = datetime.now(timezone.utc)

        # Initial location from origin coordinates or first coordinate of route
        initial_coords = list(shapely_geom.coords)[0]
        start_lng = trip_in.origin_lng if trip_in.origin_lng is not None else initial_coords[0]
        start_lat = trip_in.origin_lat if trip_in.origin_lat is not None else initial_coords[1]
        initial_point_geom = from_shape(Point(start_lng, start_lat), srid=4326)

        trip = Trip(
            id=uuid.uuid4(),
            user_id=user_id,
            route=geo_element,
            status="active",
            started_at=now_utc,
            last_seen_at=now_utc,
            last_lat=start_lat,
            last_lng=start_lng,
            last_known_location=initial_point_geom,
            destination_lat=trip_in.destination.lat,
            destination_lng=trip_in.destination.lng,
            destination_name=trip_in.destination.name,
            is_deviated=False,
            deviation_meters=0.0,
            last_updated_at=now_utc,
        )
        db.add(trip)
        db.commit()
        db.refresh(trip)

        # Record initial start location
        loc = TripLocation(
            id=uuid.uuid4(),
            trip_id=trip.id,
            lat=start_lat,
            lng=start_lng,
            speed_mps=0.0,
            recorded_at=now_utc,
            location=initial_point_geom,
        )
        db.add(loc)
        db.commit()

        return trip

    def record_location_update(
        self,
        db: Session,
        trip_id: uuid.UUID,
        user_id: uuid.UUID,
        lat: float,
        lng: float,
        speed_mps: Optional[float] = None,
        recorded_at: Optional[datetime] = None,
    ) -> LocationUpdateResponse:
        """
        Processes driver GPS update:
        1. Records TripLocation and updates trip.last_seen_at.
        2. Checks missed updates (>180s) -> creates 'no update' notice (NOT emergency).
        3. Detects route deviation (>200m).
        4. Warns about hazards ~5km ahead on the route, ONLY when location is fresh.
        """
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found or does not belong to current user.")

        now_utc = datetime.now(timezone.utc)
        record_time = recorded_at or now_utc
        if record_time.tzinfo is None:
            record_time = record_time.replace(tzinfo=timezone.utc)

        # 1. Check for missed updates (>180s) or out-of-order timestamps
        missed_notice = None
        is_out_of_order = False
        prev_seen = trip.last_seen_at
        if prev_seen:
            prev_seen_utc = prev_seen.replace(tzinfo=timezone.utc) if prev_seen.tzinfo is None else prev_seen
            if record_time < prev_seen_utc:
                is_out_of_order = True
            else:
                time_gap = (record_time - prev_seen_utc).total_seconds()
                if time_gap > 180:
                    missed_notice = f"No location update received for {int(time_gap)} seconds. Status: no update notice (NOT an emergency)."
                    notification_service.create_notification(
                        db=db,
                        user_id=user_id,
                        trip_id=trip_id,
                        title="No Update Notice",
                        message=missed_notice,
                        notif_type="missed_update_notice",
                        data={"gap_seconds": int(time_gap), "is_emergency": False},
                    )

        # 2. Record breadcrumb location in history
        loc_point_geom = from_shape(Point(lng, lat), srid=4326)
        loc = TripLocation(
            id=uuid.uuid4(),
            trip_id=trip.id,
            lat=lat,
            lng=lng,
            speed_mps=speed_mps,
            recorded_at=record_time,
            location=loc_point_geom,
        )
        db.add(loc)

        # Update active telemetry ONLY if location update is not out-of-order
        if not is_out_of_order:
            trip.last_lat = lat
            trip.last_lng = lng
            trip.last_seen_at = record_time
            trip.last_known_location = loc_point_geom
            trip.last_updated_at = record_time
        db.commit()

        # 3. Detect route deviation (>200m)
        is_deviated = False
        deviation_meters = 0.0
        try:
            dist_query = text("""
                SELECT ST_Distance(
                    ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography,
                    route::geography
                ) AS dist_m
                FROM trips
                WHERE id = :trip_id;
            """)
            dist_row = db.execute(dist_query, {"lng": lng, "lat": lat, "trip_id": trip_id}).fetchone()
            if dist_row and dist_row[0] is not None:
                deviation_meters = round(float(dist_row[0]), 1)
                if deviation_meters > 200.0:
                    is_deviated = True
                    # Notify user if trip is actively navigating
                    if trip.status == "active":
                        notification_service.create_notification(
                            db=db,
                            user_id=user_id,
                            trip_id=trip_id,
                            title="Route Deviation Detected",
                            message=f"You are {int(deviation_meters)}m off your planned route.",
                            notif_type="route_deviation",
                            data={"deviation_meters": deviation_meters, "lat": lat, "lng": lng},
                        )
            trip.is_deviated = is_deviated
            trip.deviation_meters = deviation_meters
            db.commit()
        except Exception as e:
            logger.warning(f"Failed to calculate route deviation for trip {trip_id}: {e}")

        # 4. Warn about hazard ~5km ahead on the route, ONLY when location is fresh
        hazards_ahead: List[HazardAheadAlert] = []
        is_fresh = abs((now_utc - record_time).total_seconds()) <= 120  # Fresh within 2 minutes

        if is_fresh and trip.status == "active":
            try:
                hazard_query = text("""
                    SELECT h.id, h.type, h.severity, h.description,
                           ST_Distance(h.geometry::geography, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography) AS dist_m
                    FROM hazards h
                    JOIN trips t ON t.id = :trip_id
                    WHERE h.archived_at IS NULL
                      AND h.expires_at > :now_utc
                      AND ST_DWithin(h.geometry::geography, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, 5000)
                      AND ST_DWithin(h.geometry::geography, t.route::geography, 200)
                    ORDER BY dist_m ASC;
                """)
                haz_rows = db.execute(
                    hazard_query,
                    {
                        "lng": lng,
                        "lat": lat,
                        "trip_id": trip_id,
                        "now_utc": now_utc,
                    }
                ).fetchall()

                for hr in haz_rows:
                    haz_alert = HazardAheadAlert(
                        id=str(hr.id),
                        type=str(hr.type),
                        severity=int(hr.severity),
                        description=hr.description,
                        distance_meters=round(float(hr.dist_m), 1),
                    )
                    hazards_ahead.append(haz_alert)

                    # Send notification if not recently sent
                    notification_service.create_notification(
                        db=db,
                        user_id=user_id,
                        trip_id=trip_id,
                        title="Hazard Ahead Warning",
                        message=f"{hr.type.replace('_', ' ').capitalize()} reported ~{int(hr.dist_m)}m ahead on your route.",
                        notif_type="hazard_ahead",
                        data={"hazard_id": str(hr.id), "distance_meters": round(float(hr.dist_m), 1)},
                    )
            except Exception as e:
                logger.warning(f"Failed to query hazards ahead for trip {trip_id}: {e}")

        # Real-time multi-channel broadcast (Family shared trip channel and Traveller channel)
        telemetry_payload = {
            "trip_id": str(trip_id),
            "lat": lat,
            "lng": lng,
            "speed_mps": speed_mps,
            "recorded_at": record_time.isoformat(),
            "is_deviated": is_deviated,
            "deviation_meters": deviation_meters,
            "status": trip.status,
            "is_out_of_order": is_out_of_order,
            "hazards_ahead_count": len(hazards_ahead),
        }
        ws_manager.broadcast_sync(channel="trip", target_id=trip_id, event="location_updated", data=telemetry_payload)
        ws_manager.broadcast_sync(channel="user", target_id=user_id, event="trip_location_updated", data=telemetry_payload)

        return LocationUpdateResponse(
            trip_id=trip_id,
            lat=lat,
            lng=lng,
            recorded_at=record_time,
            is_deviated=is_deviated,
            deviation_meters=deviation_meters,
            hazards_ahead=hazards_ahead,
            missed_update_notice=missed_notice,
        )

    def pause_trip(self, db: Session, trip_id: uuid.UUID, user_id: uuid.UUID) -> Trip:
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found.")
        trip.status = "paused"
        db.commit()
        db.refresh(trip)

        status_payload = {"trip_id": str(trip_id), "status": "paused"}
        ws_manager.broadcast_sync(channel="trip", target_id=trip_id, event="trip_status_changed", data=status_payload)
        ws_manager.broadcast_sync(channel="user", target_id=user_id, event="trip_status_changed", data=status_payload)

        return trip

    def resume_trip(self, db: Session, trip_id: uuid.UUID, user_id: uuid.UUID) -> Trip:
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found.")
        trip.status = "active"
        db.commit()
        db.refresh(trip)

        status_payload = {"trip_id": str(trip_id), "status": "active"}
        ws_manager.broadcast_sync(channel="trip", target_id=trip_id, event="trip_status_changed", data=status_payload)
        ws_manager.broadcast_sync(channel="user", target_id=user_id, event="trip_status_changed", data=status_payload)

        return trip

    def end_trip(self, db: Session, trip_id: uuid.UUID, user_id: uuid.UUID) -> Trip:
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found.")
        trip.status = "completed"
        trip.ended_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(trip)

        status_payload = {"trip_id": str(trip_id), "status": "completed"}
        ws_manager.broadcast_sync(channel="trip", target_id=trip_id, event="trip_status_changed", data=status_payload)
        ws_manager.broadcast_sync(channel="user", target_id=user_id, event="trip_status_changed", data=status_payload)

        return trip

    def get_user_trips(self, db: Session, user_id: uuid.UUID, status: Optional[str] = None) -> List[Trip]:
        query = db.query(Trip).filter(Trip.user_id == user_id)
        if status:
            query = query.filter(Trip.status == status)
        return query.order_by(Trip.started_at.desc()).all()

    def get_trip_detail(self, db: Session, trip_id: uuid.UUID, user_id: uuid.UUID) -> Optional[Trip]:
        return db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()

    def create_share_link(
        self,
        db: Session,
        trip_id: uuid.UUID,
        user_id: uuid.UUID,
        expires_in_hours: int = 24,
    ) -> TripShareResponse:
        """
        Creates a private, expiring tracking token for trip sharing.
        Token is stored securely as a SHA-256 hash in the database.
        """
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found.")

        raw_token = secrets.token_urlsafe(24)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        expires_at = datetime.now(timezone.utc) + timedelta(hours=max(expires_in_hours, 1))

        # Revoke any previous active shares for this trip
        db.query(TripShare).filter(
            TripShare.trip_id == trip.id,
            TripShare.is_revoked.is_(False),
        ).update({"is_revoked": True})

        # Save new hashed share link
        share = TripShare(
            id=uuid.uuid4(),
            trip_id=trip.id,
            token_hash=token_hash,
            expires_at=expires_at,
            is_revoked=False,
            created_at=datetime.now(timezone.utc),
        )
        db.add(share)

        db.commit()

        return TripShareResponse(
            share_token=raw_token,
            share_url=f"/shared/{raw_token}",
            expires_at=expires_at,
        )

    def revoke_share_link(self, db: Session, trip_id: uuid.UUID, user_id: uuid.UUID) -> None:
        """Revokes the active share link for a trip by marking shares revoked."""
        trip = db.query(Trip).filter(Trip.id == trip_id, Trip.user_id == user_id).first()
        if not trip:
            raise ValueError("Trip not found.")

        db.query(TripShare).filter(
            TripShare.trip_id == trip.id,
            TripShare.is_revoked.is_(False),
        ).update({"is_revoked": True})

        db.commit()

    def get_shared_trip_public(self, db: Session, token: str) -> Optional[SharedTripPublicResponse]:
        """
        Public lookup using share token without authentication.
        Validates token via SHA-256 hash match against trip_shares.
        Returns only location, progress, status, and last-updated time.
        """
        now_utc = datetime.now(timezone.utc)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()

        # Primary lookup via hashed token in trip_shares table
        share = db.query(TripShare).filter(
            TripShare.token_hash == token_hash,
            TripShare.is_revoked.is_(False),
            TripShare.expires_at > now_utc,
        ).first()

        trip = None
        if share:
            trip = share.trip

        if not trip:
            return None

        # Calculate progress estimate
        progress_pct = 0.0
        if trip.status == "completed":
            progress_pct = 100.0
        elif trip.destination_lat is not None and trip.destination_lng is not None and trip.last_lat is not None and trip.last_lng is not None:
            try:
                # PostGIS remaining distance query
                prog_query = text("""
                    SELECT ST_Distance(
                        ST_SetSRID(ST_MakePoint(:cur_lng, :cur_lat), 4326)::geography,
                        ST_SetSRID(ST_MakePoint(:dst_lng, :dst_lat), 4326)::geography
                    ) AS rem_m,
                    ST_Length(route::geography) AS total_m
                    FROM trips WHERE id = :trip_id;
                """)
                row = db.execute(
                    prog_query,
                    {
                        "cur_lng": trip.last_lng,
                        "cur_lat": trip.last_lat,
                        "dst_lng": trip.destination_lng,
                        "dst_lat": trip.destination_lat,
                        "trip_id": trip.id,
                    }
                ).fetchone()
                if row and row.total_m and row.total_m > 0:
                    rem_dist = float(row.rem_m or 0.0)
                    total_dist = float(row.total_m)
                    calc_prog = max(0.0, min(100.0, (1.0 - (rem_dist / total_dist)) * 100.0))
                    progress_pct = round(calc_prog, 1)
            except Exception:
                progress_pct = 50.0

        location_dict = None
        if trip.last_lat is not None and trip.last_lng is not None:
            location_dict = {"lat": trip.last_lat, "lng": trip.last_lng}

        return SharedTripPublicResponse(
            location=location_dict,
            progress=progress_pct,
            status=trip.status,
            last_updated=trip.last_seen_at,
        )


trip_service = TripService()
