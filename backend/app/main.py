import asyncio
import os
from contextlib import asynccontextmanager
import logging
from typing import Any, Dict

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import redis
from sqlalchemy import text

from app.core.config import settings
from app.db.session import engine
from app.api.endpoints.hazards import router as hazards_router
from app.api.endpoints.auth import router as auth_router
from app.api.endpoints.admin import router as admin_router
from app.api.endpoints.contacts import router as contacts_router
from app.api.endpoints.route import router as route_router
from app.api.endpoints.trips import router as trips_router
from app.api.endpoints.shared import router as shared_router
from app.api.endpoints.notifications import router as notifications_router
from app.api.endpoints.sos import router as sos_router
from app.api.endpoints.police import router as police_router
from app.api.endpoints.places import router as places_router
from app.api.endpoints.realtime import router as realtime_router
from app.api.endpoints.family import router as family_router
from app.api.endpoints.live_share import router as live_share_router
from app.api.endpoints.safety_mode import router as safety_mode_router

log_level_val = getattr(logging, str(settings.LOG_LEVEL).strip().upper(), logging.INFO)
logging.basicConfig(level=log_level_val)
logger = logging.getLogger(__name__)


async def run_safety_check_in_monitor(interval_seconds: int = 15):
    """Authoritative background worker for overdue safety check-in deadlines & grace periods."""
    from app.db.session import SessionLocal
    from app.services.safety_mode_service import safety_mode_service
    while True:
        try:
            db = SessionLocal()
            try:
                safety_mode_service.process_overdue_check_ins(db)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception as ex:
            logger.warning(f"Safety check-in monitor cycle error: {ex}")
        await asyncio.sleep(interval_seconds)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.db.init_db import init_db
    init_db()

    # Launch background hazard ingestion (startup fetch + periodic schedule)
    ingestion_task = None
    checkin_task = None
    if os.getenv("TESTING", "").lower() not in ("1", "true", "yes"):
        from app.services.hazard_service import run_scheduled_ingestion
        ingestion_task = asyncio.create_task(run_scheduled_ingestion())
        checkin_task = asyncio.create_task(run_safety_check_in_monitor(interval_seconds=15))

    yield

    if checkin_task:
        checkin_task.cancel()
        try:
            await checkin_task
        except asyncio.CancelledError:
            pass

    if ingestion_task:
        ingestion_task.cancel()
        try:
            await ingestion_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title=settings.APP_NAME,
    description="RakshaPath Safe-Travel Backend API",
    version="1.0.0",
    lifespan=lifespan,
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(contacts_router)
app.include_router(hazards_router)
app.include_router(route_router)
app.include_router(trips_router)
app.include_router(shared_router)
app.include_router(notifications_router)
app.include_router(sos_router)
app.include_router(police_router)
app.include_router(places_router)
app.include_router(realtime_router)
app.include_router(family_router)
app.include_router(live_share_router)
app.include_router(safety_mode_router)
app.include_router(admin_router)



@app.get("/")
def read_root() -> Dict[str, str]:
    return {
        "app": settings.APP_NAME,
        "status": "online",
        "version": "1.0.0",
    }


@app.get("/health", status_code=status.HTTP_200_OK)
def health_check() -> Any:
    health_status: Dict[str, Any] = {
        "status": "ok",
        "app": settings.APP_NAME,
        "environment": settings.ENVIRONMENT,
        "services": {
            "database": "unknown",
            "postgis": "unknown",
            "redis": "unknown",
        },
    }
    db_ok = False

    # 1. Check Database & PostGIS
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            health_status["services"]["database"] = "ok"
            db_ok = True

            # Check PostGIS extension
            try:
                res = conn.execute(text("SELECT PostGIS_Version();")).scalar()
                health_status["services"]["postgis"] = f"ok ({res})"
            except Exception:
                health_status["services"]["postgis"] = "down"
    except Exception as e:
        logger.error(f"Database health check failed: {e}")
        health_status["services"]["database"] = "down"
        health_status["services"]["postgis"] = "down"
        db_ok = False

    # 2. Check Redis (optional: ok / not_configured / down)
    if not settings.REDIS_URL or settings.REDIS_URL.strip() == "":
        health_status["services"]["redis"] = "not_configured"
    else:
        try:
            r = redis.from_url(settings.REDIS_URL, socket_timeout=1.0)
            if r.ping():
                health_status["services"]["redis"] = "ok"
            else:
                health_status["services"]["redis"] = "down"
        except Exception:
            health_status["services"]["redis"] = "down"

    # Return HTTP 200 as long as the database works
    if not db_ok:
        health_status["status"] = "degraded"
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=health_status,
        )

    return health_status
