import os
os.environ["TESTING"] = "1"

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.core.config import settings, normalize_database_url
from app.main import app as fastapi_app
from app.core.deps import get_db


def get_effective_urls():
    test_url = os.environ.get("TEST_DATABASE_URL")
    if test_url is None:
        test_url = getattr(settings, "TEST_DATABASE_URL", "")
    test_url = (test_url or "").strip()

    prod_url = os.environ.get("DATABASE_URL")
    if prod_url is None:
        prod_url = getattr(settings, "DATABASE_URL", "")
    prod_url = (prod_url or "").strip()

    return test_url, prod_url


def pytest_sessionstart(session):
    """Refuse to run tests if TEST_DATABASE_URL is missing, empty, or equals primary DATABASE_URL."""
    test_url, prod_url = get_effective_urls()

    if not test_url:
        pytest.exit(
            "\n" + "=" * 80 + "\n"
            "SAFETY REFUSAL: TEST_DATABASE_URL is missing or empty in environment / .env.\n"
            "Tests must NEVER run against or touch the real/production database!\n"
            "Please configure a dedicated TEST_DATABASE_URL in .env (distinct from DATABASE_URL).\n"
            + "=" * 80 + "\n",
            returncode=1,
        )

    norm_test = normalize_database_url(test_url)
    norm_prod = normalize_database_url(prod_url)

    if norm_test == norm_prod:
        pytest.exit(
            "\n" + "=" * 80 + "\n"
            "SAFETY REFUSAL: TEST_DATABASE_URL equals DATABASE_URL!\n"
            "Tests must NEVER run against or touch the real/production database!\n"
            "Please set a separate test database URL in .env.\n"
            + "=" * 80 + "\n",
            returncode=1,
        )


test_url, prod_url = get_effective_urls()
norm_test = normalize_database_url(test_url)
norm_prod = normalize_database_url(prod_url)

if norm_test and norm_test != norm_prod:
    settings.DATABASE_URL = norm_test
    settings.TEST_DATABASE_URL = norm_test
    connect_args = {"connect_timeout": 3, "options": "-c timezone=utc"} if "sqlite" not in norm_test else {}
    try:
        candidate_engine = create_engine(norm_test, connect_args=connect_args)
        with candidate_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        test_engine = candidate_engine
        TestSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
        import app.db.session
        app.db.session.engine = test_engine
        app.db.session.SessionLocal = TestSessionLocal
        DB_AVAILABLE = True
    except Exception:
        test_engine = None
        TestSessionLocal = None
        DB_AVAILABLE = False
else:
    test_engine = None
    TestSessionLocal = None
    DB_AVAILABLE = False


@pytest.fixture(scope="function", autouse=True)
def override_fastapi_db():
    if not TestSessionLocal or not DB_AVAILABLE:
        yield
        return

    def _test_get_db():
        session = TestSessionLocal()
        try:
            yield session
        finally:
            session.close()

    fastapi_app.dependency_overrides[get_db] = _test_get_db
    yield
    fastapi_app.dependency_overrides[get_db] = _test_get_db


@pytest.fixture(scope="function")
def db():
    if not test_engine:
        pytest.skip("TEST_DATABASE_URL is not set or invalid.")
    if not DB_AVAILABLE:
        pytest.skip("Test database is currently unreachable.")
    session = TestSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture(scope="function")
def client():
    from fastapi.testclient import TestClient
    with TestClient(fastapi_app) as test_client:
        yield test_client
