import logging
import math
import uuid
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Dict, Any
from shapely.geometry import shape, mapping
from geoalchemy2.shape import from_shape, to_shape
from sqlalchemy.orm import Session
from sqlalchemy import text, func

from app.models.hazard import Hazard, HazardSourceLog
from app.models.police import PoliceIncident
from app.schemas.hazard import HazardCreate, HazardResponse, GeoJSONGeometry, IngestSummaryResponse
from app.connectors.sample_seed import SampleSeedConnector
from app.connectors.tomtom import TomTomConnector
from app.connectors.open_meteo import OpenMeteoConnector
from app.core.config import settings
from app.core.security import redact_secrets

logger = logging.getLogger(__name__)


class DeduplicationResult(int):
    """Result object that acts like an int (saved count) while exposing saved and skipped counts."""
    saved: int
    skipped: int

    def __new__(cls, saved: int, skipped: int = 0):
        obj = super().__new__(cls, saved)
        obj.saved = saved
        obj.skipped = skipped
        return obj

    def __iter__(self):
        return iter((self.saved, self.skipped))


class HazardIngestionService:
    """Core domain service for orchestrating hazard ingestion, spatial deduplication, persistence and expiry."""

    def __init__(self):
        self.connectors = {
            "seed": SampleSeedConnector(),
            "tomtom": TomTomConnector(),
            "open_meteo": OpenMeteoConnector(),
        }

    def log_source_run(
        self,
        db: Session,
        source: str,
        status: str,
        records_count: int = 0,
        error: Optional[str] = None,
    ) -> HazardSourceLog:
        """Records the outcome of an external data ingestion run."""
        log_entry = HazardSourceLog(
            id=uuid.uuid4(),
            source=source,
            fetched_at=datetime.now(timezone.utc),
            status=status,
            records_count=records_count,
            error=error,
        )

        db.add(log_entry)
        db.commit()
        db.refresh(log_entry)
        return log_entry

    def deduplicate_and_persist(self, db: Session, hazards: List[HazardCreate]) -> DeduplicationResult:
        """
        Spatially deduplicates incoming hazards against active records in the database.
        Merges duplicates within 50m distance of matching hazard type, otherwise creates a new record.
        Uses savepoints (db.begin_nested()) per hazard so one bad row never rejects the batch.
        Uses upsert on id so repeated runs update existing records instead of failing.
        """
        saved_count = 0
        skipped_count = 0
        proximity_meters = settings.HAZARD_DEDUPLICATION_DISTANCE_METERS

        # Ensure session is clean and not stuck in an aborted transaction
        try:
            db.rollback()
        except Exception:
            pass

        for h in hazards:
            try:
                geom_obj = shape(h.geometry.model_dump())
                geo_element = from_shape(geom_obj, srid=4326)
                geom_wkt = geom_obj.wkt

                with db.begin_nested():
                    # 1. Exact ID match check (upsert on id)
                    existing = None
                    if h.id:
                        existing = db.query(Hazard).filter(
                            Hazard.id == h.id,
                        ).first()

                    # 2. Spatial proximity check for active hazards of same type if no exact ID match
                    if not existing:
                        spatial_query = text("""
                            SELECT id FROM hazards
                            WHERE type = :htype
                              AND archived_at IS NULL
                              AND ST_DWithin(geometry::geography, ST_GeomFromText(:wkt, 4326)::geography, :distance_m)
                            LIMIT 1;
                        """)
                        match = db.execute(
                            spatial_query,
                            {
                                "htype": h.type,
                                "wkt": geom_wkt,
                                "distance_m": proximity_meters,
                            }
                        ).fetchone()

                        if match:
                            existing = db.query(Hazard).filter(Hazard.id == match[0]).first()

                    if existing:
                        # Upsert / Merge into existing record
                        existing.type = h.type
                        existing.geometry = geo_element
                        existing.severity = max(existing.severity, h.severity)
                        existing.confidence = max(existing.confidence, h.confidence)
                        existing.source = h.source
                        existing.archived_at = None
                        existing_exp = existing.expires_at.replace(tzinfo=timezone.utc) if (existing.expires_at and existing.expires_at.tzinfo is None) else existing.expires_at
                        incoming_exp = h.expires_at.replace(tzinfo=timezone.utc) if (h.expires_at and h.expires_at.tzinfo is None) else h.expires_at
                        existing.expires_at = max(existing_exp, incoming_exp)
                        if h.description and h.description not in (existing.description or ""):
                            existing.description = f"{existing.description}; {h.description}" if existing.description else h.description
                    else:
                        hazard_id = h.id or f"haz-{uuid.uuid4().hex[:12]}"
                        new_hazard = Hazard(
                            id=hazard_id,
                            type=h.type,
                            geometry=geo_element,
                            severity=h.severity,
                            confidence=h.confidence,
                            source=h.source,
                            description=h.description,
                            created_at=h.created_at or datetime.now(timezone.utc),
                            expires_at=h.expires_at,
                        )
                        db.add(new_hazard)

                    # Flush inside savepoint to catch any database-level errors immediately
                    db.flush()

                saved_count += 1
            except Exception as row_exc:
                safe_row_err = redact_secrets(str(row_exc))
                logger.warning(f"Skipping invalid hazard row '{getattr(h, 'id', None)}': {safe_row_err}")
                skipped_count += 1

        try:
            db.commit()
        except Exception as commit_exc:
            try:
                db.rollback()
            except Exception:
                pass
            safe_commit_err = redact_secrets(str(commit_exc))
            logger.error(f"Failed to commit deduplicated hazards batch: {safe_commit_err}")
            raise RuntimeError(f"Database commit error: {safe_commit_err}") from commit_exc

        return DeduplicationResult(saved=saved_count, skipped=skipped_count)

    def archive_expired_hazards(self, db: Session) -> int:
        """Marks hazards past their expiry timestamp as archived in a single batch query."""
        now_utc = datetime.now(timezone.utc)
        archived_count = db.query(Hazard).filter(
            Hazard.expires_at <= now_utc,
            Hazard.archived_at.is_(None),
        ).update({Hazard.archived_at: now_utc}, synchronize_session=False)

        if archived_count:
            db.commit()
            logger.info(f"Archived {archived_count} expired hazards.")

        return int(archived_count or 0)

    def ingest_source(self, db: Session, source_name: str, bbox: Optional[str] = None) -> int:
        """Fetches from a single connector and stores hazards."""
        if source_name not in self.connectors:
            raise ValueError(f"Unknown connector source: '{source_name}'. Available: {list(self.connectors.keys())}")

        connector = self.connectors[source_name]
        try:
            hazards = connector.fetch_hazards(bbox=bbox)
            count = self.deduplicate_and_persist(db, hazards)
            self.log_source_run(db, source=source_name, status="success", records_count=count)
            return count
        except Exception as e:
            logger.error(f"Ingestion failed for source '{source_name}': {e}")
            self.log_source_run(db, source=source_name, status="failed", records_count=0, error=str(e))
            raise

    def ingest_all(
        self,
        db: Optional[Session] = None,
        bbox: Optional[str] = None,
        sources: Optional[List[str]] = None,
    ) -> IngestSummaryResponse:
        """Orchestrates ingestion from all active connectors, deduplicates and archives expired records."""
        # Use a fresh session per ingestion run if not explicitly provided
        if db is None:
            from app.db.session import SessionLocal
            with SessionLocal() as fresh_session:
                return self.ingest_all(db=fresh_session, bbox=bbox, sources=sources)

        # By rule: live ingestion only, no seed or mock data by default
        target_sources = list(sources) if sources is not None else ["tomtom", "open_meteo"]
        if sources is None and settings.DEMO_MODE:
            tomtom = self.connectors.get("tomtom")
            if not tomtom or not getattr(tomtom, "is_configured", lambda: False)():
                if "seed" in self.connectors and "seed" not in target_sources:
                    target_sources.append("seed")
        total_ingested = 0
        run_logs: List[Dict[str, Any]] = []
        counts: Dict[str, Dict[str, Any]] = {}

        for src in target_sources:
            if src not in self.connectors:
                continue
            connector = self.connectors[src]

            # Ensure session is clean before starting this connector run
            try:
                db.rollback()
            except Exception:
                pass

            # 1. Check if connector is configured
            if hasattr(connector, "is_configured") and not connector.is_configured():
                log_msg = f"[Ingestion] source={src}, fetched=0, saved=0, skipped=0, error=not configured"
                logger.info(log_msg)
                print(log_msg)

                try:
                    log_entry = self.log_source_run(db, source=src, status="not_configured", records_count=0, error="not configured")
                    fetched_at_str = log_entry.fetched_at.isoformat()
                except Exception as log_err:
                    db.rollback()
                    logger.warning(f"Failed to record not_configured log for {src}: {log_err}")
                    fetched_at_str = datetime.now(timezone.utc).isoformat()

                counts[src] = {
                    "fetched": 0,
                    "saved": 0,
                    "skipped": 0,
                    "status": "not_configured",
                    "error": "not configured",
                }
                run_logs.append({
                    "source": src,
                    "status": "not_configured",
                    "fetched": 0,
                    "saved": 0,
                    "skipped": 0,
                    "error": "not configured",
                    "records_count": 0,
                    "fetched_at": fetched_at_str,
                })
                continue

            # 2. Fetch from connector
            fetched_count = 0
            try:
                hazards = connector.fetch_hazards(bbox=bbox)
                fetched_count = len(hazards)
            except Exception as e:
                try:
                    db.rollback()
                except Exception:
                    pass
                err_str = redact_secrets(str(e))
                log_msg = f"[Ingestion] source={src}, fetched=0, saved=0, skipped=0, error={err_str}"
                logger.warning(log_msg)
                print(log_msg)

                try:
                    log_entry = self.log_source_run(db, source=src, status="failed", records_count=0, error=err_str)
                    fetched_at_str = log_entry.fetched_at.isoformat()
                except Exception as log_err:
                    db.rollback()
                    logger.warning(f"Failed to record failed log for {src}: {log_err}")
                    fetched_at_str = datetime.now(timezone.utc).isoformat()

                counts[src] = {
                    "fetched": 0,
                    "saved": 0,
                    "skipped": 0,
                    "status": "failed",
                    "error": err_str,
                }
                run_logs.append({
                    "source": src,
                    "status": "failed",
                    "fetched": 0,
                    "saved": 0,
                    "skipped": 0,
                    "error": err_str,
                    "records_count": 0,
                    "fetched_at": fetched_at_str,
                })
                continue

            # 3. Persist fetched hazards (fetched_count is preserved even if error happens)
            try:
                dedup_res = self.deduplicate_and_persist(db, hazards)
                saved_count = getattr(dedup_res, "saved", int(dedup_res) if isinstance(dedup_res, (int, float)) else 0)
                skipped_count = getattr(dedup_res, "skipped", 0)
                total_ingested += saved_count

                log_msg = f"[Ingestion] source={src}, fetched={fetched_count}, saved={saved_count}, skipped={skipped_count}, error=none"
                logger.info(log_msg)
                print(log_msg)

                try:
                    log_entry = self.log_source_run(db, source=src, status="success", records_count=saved_count)
                    fetched_at_str = log_entry.fetched_at.isoformat()
                except Exception as log_err:
                    db.rollback()
                    logger.warning(f"Failed to record success log for {src}: {log_err}")
                    fetched_at_str = datetime.now(timezone.utc).isoformat()

                counts[src] = {
                    "fetched": fetched_count,
                    "saved": saved_count,
                    "skipped": skipped_count,
                    "status": "success",
                    "error": None,
                }
                run_logs.append({
                    "source": src,
                    "status": "success",
                    "fetched": fetched_count,
                    "saved": saved_count,
                    "skipped": skipped_count,
                    "records_count": saved_count,
                    "fetched_at": fetched_at_str,
                })
            except Exception as e:
                try:
                    db.rollback()
                except Exception:
                    pass
                err_str = redact_secrets(str(e))
                log_msg = f"[Ingestion] source={src}, fetched={fetched_count}, saved=0, skipped={fetched_count}, error={err_str}"
                logger.warning(log_msg)
                print(log_msg)

                try:
                    log_entry = self.log_source_run(db, source=src, status="failed", records_count=0, error=err_str)
                    fetched_at_str = log_entry.fetched_at.isoformat()
                except Exception as log_err:
                    db.rollback()
                    logger.warning(f"Failed to record failure log for {src}: {log_err}")
                    fetched_at_str = datetime.now(timezone.utc).isoformat()

                counts[src] = {
                    "fetched": fetched_count,
                    "saved": 0,
                    "skipped": fetched_count,
                    "status": "failed",
                    "error": err_str,
                }
                run_logs.append({
                    "source": src,
                    "status": "failed",
                    "fetched": fetched_count,
                    "saved": 0,
                    "skipped": fetched_count,
                    "error": err_str,
                    "records_count": 0,
                    "fetched_at": fetched_at_str,
                })

        try:
            archived = self.archive_expired_hazards(db)
        except Exception as arch_exc:
            db.rollback()
            safe_arch_err = redact_secrets(str(arch_exc))
            logger.warning(f"Failed to archive expired hazards: {safe_arch_err}")
            archived = 0

        return IngestSummaryResponse(
            status="completed",
            sources_processed=target_sources,
            hazards_ingested=total_ingested,
            hazards_archived=archived,
            counts=counts,
            logs=run_logs,
        )

    def get_active_hazards(
        self,
        db: Session,
        bbox: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        radius_km: Optional[float] = None,
        hazard_type: Optional[str] = None,
        min_severity: Optional[int] = None,
        severity: Optional[int] = None,
        include_weather: bool = True,
        include_demo: bool = False,
    ) -> List[HazardResponse]:
        """Queries active (non-archived, non-expired) hazards with multi-region bbox/radial filters and live connectors."""
        now_utc = datetime.now(timezone.utc)
        query = db.query(Hazard).filter(
            Hazard.archived_at.is_(None),
            Hazard.expires_at > now_utc,
        )

        if not include_demo:
            query = query.filter(
                Hazard.source.notin_(["seed", "simulated_demo", "demo", "sample"])
            )

        if hazard_type:
            query = query.filter(Hazard.type == hazard_type)

        if severity is not None:
            query = query.filter(Hazard.severity == severity)
        elif min_severity is not None:
            query = query.filter(Hazard.severity >= min_severity)

        bbox_coords = None
        if bbox:
            # Parse bbox [min_lon, min_lat, max_lon, max_lat]
            try:
                parts = [float(x.strip()) for x in bbox.split(",")]
                if len(parts) == 4:
                    min_lon, min_lat, max_lon, max_lat = parts
                    bbox_coords = (min_lon, min_lat, max_lon, max_lat)
                    query = query.filter(
                        func.ST_Intersects(
                            Hazard.geometry,
                            func.ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326),
                        )
                    )
            except Exception as e:
                logger.warning(f"Error parsing bbox filter '{bbox}': {e}")
        elif lat is not None and lon is not None and radius_km is not None and radius_km > 0:
            deg_lat = radius_km / 111.0
            deg_lon = radius_km / (111.0 * max(0.01, abs(math.cos(math.radians(lat)))))
            bbox_coords = (lon - deg_lon, lat - deg_lat, lon + deg_lon, lat + deg_lat)
            query = query.filter(
                func.ST_DWithin(
                    Hazard.geometry,
                    func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326),
                    deg_lat,
                )
            )

        hazards = query.all()

        # Check for live weather hazards in the bounding box if Open-Meteo is available
        if include_weather and bbox_coords and "open_meteo" in self.connectors:
            try:
                existing_weather = [h for h in hazards if h.source == "open_meteo"]
                if not existing_weather:
                    open_meteo = self.connectors["open_meteo"]
                    bbox_str = f"{bbox_coords[0]},{bbox_coords[1]},{bbox_coords[2]},{bbox_coords[3]}"
                    weather_hazards = open_meteo.fetch_hazards(bbox=bbox_str)
                    if weather_hazards:
                        self.deduplicate_and_persist(db, weather_hazards)
                        hazards = query.all()
            except Exception as meteo_err:
                logger.debug(f"Live Open-Meteo query returned no extra hazards: {meteo_err}")

        results: List[HazardResponse] = []

        for h in hazards:
            geom_shapely = to_shape(h.geometry)
            geom_geojson = mapping(geom_shapely)
            v_status = "live_feed"
            if h.source in ("seed", "simulated_demo", "demo", "sample"):
                v_status = "simulated_demo"
            elif h.source == "open_meteo":
                v_status = "live_weather"
            elif h.source == "tomtom":
                v_status = "live_traffic"
            elif "police" in h.source:
                v_status = "verified_police"
            elif h.source == "user":
                v_status = "unverified_user"

            results.append(
                HazardResponse(
                    id=h.id,
                    type=h.type,
                    severity=h.severity,
                    confidence=h.confidence,
                    source=h.source,
                    description=h.description,
                    geometry=GeoJSONGeometry(**geom_geojson),
                    created_at=h.created_at,
                    expires_at=h.expires_at,
                    archived_at=h.archived_at,
                    verification_status=v_status,
                )
            )

        # Include active PoliceIncidents as verified police hazard layers in this area
        try:
            police_query = db.query(PoliceIncident).filter(
                PoliceIncident.status != "resolved"
            )
            if not include_demo:
                police_query = police_query.filter(PoliceIncident.simulated.is_(False))

            if bbox_coords:
                min_lon, min_lat, max_lon, max_lat = bbox_coords
                police_query = police_query.filter(
                    PoliceIncident.lng >= min_lon,
                    PoliceIncident.lng <= max_lon,
                    PoliceIncident.lat >= min_lat,
                    PoliceIncident.lat <= max_lat,
                )
            active_incidents = police_query.all()
            sev_map = {"critical": 4, "high": 3, "medium": 2, "low": 1}
            for inc in active_incidents:
                inc_sev = sev_map.get(str(inc.severity).lower(), 3)
                is_sim = bool(inc.simulated)
                results.append(
                    HazardResponse(
                        id=f"police-{inc.id}",
                        type=f"police_{inc.incident_type}" if inc.incident_type else "police_incident",
                        severity=inc_sev,
                        confidence=0.98 if not is_sim else 0.85,
                        source="police_verified" if not is_sim else "police_simulated",
                        description=f"[{inc.incident_number}] {inc.description or 'Active Police Incident'} ({inc.status.title()})",
                        geometry=GeoJSONGeometry(type="Point", coordinates=[inc.lng, inc.lat]),
                        created_at=inc.created_at,
                        expires_at=datetime.now(timezone.utc) + timedelta(hours=8),
                        archived_at=None,
                        verification_status="verified_police" if not is_sim else "simulated_demo",
                    )
                )
        except Exception as p_err:
            logger.debug(f"Police incident layer query skipped: {p_err}")

        return results

    def get_hazard_by_id(self, db: Session, hazard_id: str) -> Optional[HazardResponse]:
        """Retrieve a single hazard by ID."""
        h = db.query(Hazard).filter(Hazard.id == hazard_id).first()
        if not h:
            return None
        geom_shapely = to_shape(h.geometry)
        geom_geojson = mapping(geom_shapely)
        return HazardResponse(
            id=h.id,
            type=h.type,
            severity=h.severity,
            confidence=h.confidence,
            source=h.source,
            description=h.description,
            geometry=GeoJSONGeometry(**geom_geojson),
            created_at=h.created_at,
            expires_at=h.expires_at,
            archived_at=h.archived_at,
        )

    def get_ingestion_logs(self, db: Session, limit: int = 20) -> List[HazardSourceLog]:
        return db.query(HazardSourceLog).order_by(HazardSourceLog.fetched_at.desc()).limit(limit).all()


hazard_service = HazardIngestionService()


def run_ingestion_sync() -> IngestSummaryResponse:
    """Helper to run a full ingestion cycle with its own DB session."""
    from app.db.session import SessionLocal
    with SessionLocal() as db:
        return hazard_service.ingest_all(db=db)


async def run_scheduled_ingestion() -> None:
    """Background task that runs hazard ingestion on startup and on a periodic schedule."""
    import asyncio
    logger.info("Hazard ingestion background worker started.")

    # 1. Startup run (runs immediately)
    try:
        await asyncio.to_thread(run_ingestion_sync)
    except Exception as e:
        logger.error(f"Startup hazard ingestion run encountered an error: {e}")

    # 2. Periodic scheduled runs
    while True:
        interval_seconds = max(settings.INGESTION_INTERVAL_MINUTES * 60, 60)
        try:
            await asyncio.sleep(interval_seconds)
            await asyncio.to_thread(run_ingestion_sync)
        except asyncio.CancelledError:
            logger.info("Hazard ingestion background worker stopped.")
            break
        except Exception as e:
            logger.error(f"Scheduled hazard ingestion run encountered an error: {e}")
