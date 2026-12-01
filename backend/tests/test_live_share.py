import uuid
import pytest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.models.user import User
from app.models.live_share import LiveLocationShare
from app.core.deps import get_current_user, get_db

@pytest.fixture
def client():
    return TestClient(app)

def test_live_share_endpoints(client, db):
    test_user = User(
        id=uuid.uuid4(),
        name="Independent Traveller",
        email=f"traveller_{uuid.uuid4().hex[:6]}@example.com",
        role="user",
    )
    db.add(test_user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: test_user
    app.dependency_overrides[get_db] = lambda: db

    try:
        # 1. Create live share session without journey
        res = client.post("/location-share/session", json={"duration_hours": 6})
        assert res.status_code == 201
        data = res.json()
        assert "share_token" in data
        assert "share_url" in data
        share_token = data["share_token"]
        assert len(share_token) >= 20

        # 2. Update device location
        loc_res = client.post("/location-share/locations", json={
            "lat": 12.9716,
            "lng": 77.5946,
            "accuracy_m": 6.2,
            "speed_mps": 1.5,
        })
        assert loc_res.status_code == 200
        loc_data = loc_res.json()
        assert loc_data["status"] == "active"
        assert loc_data["current_lat"] == 12.9716
        assert loc_data["current_lng"] == 77.5946
        assert loc_data["accuracy_m"] == 6.2

        # 3. Public recipient query
        pub_res = client.get(f"/shared-live/{share_token}")
        assert pub_res.status_code == 200
        pub_data = pub_res.json()
        assert pub_data["status"] == "active"
        assert pub_data["traveller_name"] == "Independent Traveller"
        assert pub_data["current_lat"] == 12.9716
        assert pub_data["current_lng"] == 77.5946
        assert pub_data["accuracy_m"] == 6.2

        # 4. Stop and revoke session
        revoke_res = client.delete("/location-share/session")
        assert revoke_res.status_code == 200
        assert revoke_res.json()["status"] == "revoked"

        # 5. Public query after revocation must 404
        post_revoke = client.get(f"/shared-live/{share_token}")
        assert post_revoke.status_code == 404

    finally:
        app.dependency_overrides.pop(get_current_user, None)
        app.dependency_overrides.pop(get_db, None)
