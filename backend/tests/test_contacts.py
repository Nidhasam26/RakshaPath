import uuid
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.user import User, Contact
from app.core.deps import get_current_user, get_db


@pytest.fixture
def client():
    return TestClient(app)


def test_contacts_unauthenticated(client):
    """Accessing /contacts without auth header must return 401."""
    res = client.get("/contacts")
    assert res.status_code == 401
    assert "detail" in res.json()


def test_contacts_crud_and_scoping(client, db):
    """Verify full CRUD lifecycle on /contacts and user scoping."""
    user_a = User(
        id=uuid.uuid4(),
        name="User A",
        email="usera_contacts@test.com",
        role="user",
    )
    user_b = User(
        id=uuid.uuid4(),
        name="User B",
        email="userb_contacts@test.com",
        role="user",
    )
    db.add_all([user_a, user_b])
    db.commit()

    try:
        # 1. User A creates a contact
        app.dependency_overrides[get_current_user] = lambda: user_a
        app.dependency_overrides[get_db] = lambda: db

        create_res = client.post(
            "/contacts",
            json={
                "name": "Emergency Mom",
                "phone": "+919876543210",
                "type": "family",
            },
        )
        assert create_res.status_code == 201
        created_data = create_res.json()
        contact_id = created_data["id"]
        assert created_data["name"] == "Emergency Mom"
        assert created_data["phone"] == "+919876543210"
        assert created_data["type"] == "family"
        assert created_data["user_id"] == str(user_a.id)

        # 2. User A lists contacts
        list_res = client.get("/contacts")
        assert list_res.status_code == 200
        items = list_res.json()
        assert any(c["id"] == contact_id for c in items)

        # 3. User A gets single contact
        get_res = client.get(f"/contacts/{contact_id}")
        assert get_res.status_code == 200
        assert get_res.json()["name"] == "Emergency Mom"

        # 4. User A updates contact
        put_res = client.put(
            f"/contacts/{contact_id}",
            json={
                "name": "Mother (Updated)",
                "phone": "+919876543299",
            },
        )
        assert put_res.status_code == 200
        assert put_res.json()["name"] == "Mother (Updated)"
        assert put_res.json()["phone"] == "+919876543299"
        assert put_res.json()["type"] == "family"

        # 5. User B CANNOT see or access User A's contact (scoping)
        app.dependency_overrides[get_current_user] = lambda: user_b

        b_list = client.get("/contacts")
        assert b_list.status_code == 200
        assert not any(c["id"] == contact_id for c in b_list.json())

        b_get = client.get(f"/contacts/{contact_id}")
        assert b_get.status_code == 404

        b_put = client.put(
            f"/contacts/{contact_id}",
            json={"name": "Hacked Name"},
        )
        assert b_put.status_code == 404

        b_del = client.delete(f"/contacts/{contact_id}")
        assert b_del.status_code == 404

        # 6. User A deletes contact
        app.dependency_overrides[get_current_user] = lambda: user_a
        del_res = client.delete(f"/contacts/{contact_id}")
        assert del_res.status_code == 204

        # 7. Contact is gone
        get_after = client.get(f"/contacts/{contact_id}")
        assert get_after.status_code == 404

    finally:
        app.dependency_overrides.clear()
        # Clean up database
        db.query(Contact).filter(Contact.user_id.in_([user_a.id, user_b.id])).delete()
        db.query(User).filter(User.id.in_([user_a.id, user_b.id])).delete()
        db.commit()


def test_contacts_validation(client, db):
    """Invalid contact type or missing fields must fail validation."""
    user = User(
        id=uuid.uuid4(),
        name="Validation User",
        email="val_contacts@test.com",
        role="user",
    )
    db.add(user)
    db.commit()

    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db

    try:
        # Invalid type (e.g. 'friend')
        bad_type_res = client.post(
            "/contacts",
            json={
                "name": "Friend Name",
                "phone": "+919876543210",
                "type": "friend",
            },
        )
        assert bad_type_res.status_code == 422

        # Missing name
        bad_name_res = client.post(
            "/contacts",
            json={
                "name": "",
                "phone": "+919876543210",
                "type": "family",
            },
        )
        assert bad_name_res.status_code == 422
    finally:
        app.dependency_overrides.clear()
        db.delete(user)
        db.commit()
