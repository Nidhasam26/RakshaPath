import os
from datetime import datetime, timezone
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

from app.core.config import settings

# If DATABASE_URL is provided, connect to it with pre-ping enabled.
# In production, require DATABASE_URL and forbid silent fallback to in-memory/SQLite.
# In testing or local development without DATABASE_URL, provide an in-memory SQLite engine so test discovery succeeds.
is_prod = str(getattr(settings, "ENVIRONMENT", "")).lower() in ("production", "prod", "staging")
is_testing = os.environ.get("TESTING") == "1"

connect_args = {}
if settings.DATABASE_URL:
    if "sqlite" in settings.DATABASE_URL:
        connect_args = {"check_same_thread": False}
    else:
        connect_args = {"connect_timeout": 3, "options": "-c timezone=utc"}

    engine = create_engine(
        settings.DATABASE_URL,
        connect_args=connect_args,
        pool_pre_ping=True,
    )
elif is_prod and not is_testing:
    raise RuntimeError(
        "CRITICAL PRODUCTION CONFIGURATION ERROR: DATABASE_URL is not configured. "
        "Production environments MUST NOT run with in-memory or SQLite storage. "
        "Please provide a valid PostgreSQL/PostGIS connection string via DATABASE_URL in backend/.env."
    )
else:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def utcnow() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
