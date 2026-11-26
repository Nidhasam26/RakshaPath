"""One-off script: remove stale test-only users left in real Neon DB by broken test runs."""
from sqlalchemy import create_engine, text

REAL_NEON_URL = (
    "postgresql://neondb_owner:npg_FXf3MmH5CBOZ"
    "@ep-cool-pond-ber53qv7-pooler.c-9.us-east-2.aws.neon.tech"
    "/neondb?sslmode=require&channel_binding=require"
)

TEST_EMAILS = (
    "nav_tester@test.com",
    "sharing_tester@test.com",
    "trip_driver@test.com",
)

engine = create_engine(REAL_NEON_URL)
with engine.begin() as conn:
    rows = conn.execute(
        text("SELECT id, email FROM users WHERE email = ANY(:emails)"),
        {"emails": list(TEST_EMAILS)},
    ).fetchall()
    if not rows:
        print("No stale test users found in real Neon DB.")
    else:
        print(f"Found {len(rows)} stale test user(s):")
        for r in rows:
            print(f"  {r.email} ({r.id})")

        # Delete in correct FK order: trip_locations -> trips -> trip_shares -> notifications -> users
        for r in rows:
            uid = r.id
            conn.execute(text("DELETE FROM trip_locations WHERE trip_id IN (SELECT id FROM trips WHERE user_id = :uid)"), {"uid": uid})
            conn.execute(text("DELETE FROM trip_shares WHERE trip_id IN (SELECT id FROM trips WHERE user_id = :uid)"), {"uid": uid})
            conn.execute(text("DELETE FROM trips WHERE user_id = :uid"), {"uid": uid})
            conn.execute(text("DELETE FROM notifications WHERE user_id = :uid"), {"uid": uid})
            conn.execute(text("DELETE FROM hazards WHERE id LIKE 'test-trip-ahead-haz-%'"))
        conn.execute(
            text("DELETE FROM users WHERE email = ANY(:emails)"),
            {"emails": list(TEST_EMAILS)},
        )
        print("Deleted successfully.")
