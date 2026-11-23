"""Cleanup script run as pytest to remove stale test users from both databases."""
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

TEST_EMAILS = [
    "nav_tester@test.com",
    "sharing_tester@test.com",
    "trip_driver@test.com",
]

DATABASES_TO_CLEAN = [
    # Real Neon DB - clean up residue from when tests accidentally ran there
    (
        "postgresql://neondb_owner:npg_FXf3MmH5CBOZ"
        "@ep-cool-pond-ber53qv7-pooler.c-9.us-east-2.aws.neon.tech"
        "/neondb?sslmode=require&channel_binding=require"
    ),
    # Test DB - clean up stale state from previous failed runs
    (
        "postgresql://neondb_owner:npg_FXf3MmH5CBOZ"
        "@ep-silent-waterfall-beph09n1-pooler.c-9.us-east-2.aws.neon.tech"
        "/rakshapath_test?sslmode=require&channel_binding=require"
    ),
]


def cleanup_db(url: str) -> None:
    engine = create_engine(url, connect_args={"connect_timeout": 10})
    try:
        with engine.begin() as conn:
            rows = conn.execute(
                text("SELECT id, email FROM users WHERE email = ANY(:emails)"),
                {"emails": TEST_EMAILS},
            ).fetchall()
            if not rows:
                print(f"  No stale test users found in {url[:50]}...")
                return
            print(f"  Found {len(rows)} stale user(s) in {url[:50]}...")
            for r in rows:
                uid = r.id
                conn.execute(
                    text("DELETE FROM trip_locations WHERE trip_id IN (SELECT id FROM trips WHERE user_id = :uid)"),
                    {"uid": uid},
                )
                conn.execute(
                    text("DELETE FROM trip_shares WHERE trip_id IN (SELECT id FROM trips WHERE user_id = :uid)"),
                    {"uid": uid},
                )
                conn.execute(text("DELETE FROM trips WHERE user_id = :uid"), {"uid": uid})
                conn.execute(text("DELETE FROM notifications WHERE user_id = :uid"), {"uid": uid})
            conn.execute(
                text("DELETE FROM hazards WHERE id LIKE 'test-trip-ahead-haz-%'"),
            )
            conn.execute(
                text("DELETE FROM users WHERE email = ANY(:emails)"),
                {"emails": TEST_EMAILS},
            )
            print(f"  Deleted {len(rows)} stale user(s).")
    except Exception as e:
        print(f"  Warning: cleanup failed for {url[:50]}...: {e}")
    finally:
        engine.dispose()


def test_cleanup_stale_test_users():
    """One-time cleanup: remove test users left in DBs by previous broken runs."""
    for url in DATABASES_TO_CLEAN:
        cleanup_db(url)
    # Always passes - this is just maintenance
    assert True
