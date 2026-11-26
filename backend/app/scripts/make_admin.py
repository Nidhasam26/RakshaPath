import sys
from typing import Optional
from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.models.user import User


def promote_to_admin(email: str, db: Optional[Session] = None) -> bool:
    """Promotes an existing user identified by email to admin role."""
    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True

    try:
        user = db.query(User).filter(User.email.ilike(email.strip())).first()
        if not user:
            print(f"[make_admin] Error: No user found with email '{email}'.")
            return False

        user.role = "admin"
        db.commit()
        print(f"[make_admin] Success: User '{user.name}' ({user.email}) has been granted the 'admin' role.")
        return True
    finally:
        if close_db:
            db.close()


def list_admins(db: Optional[Session] = None) -> None:
    """Lists all users with admin role."""
    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True

    try:
        admins = db.query(User).filter(User.role == "admin").all()
        print(f"\n[make_admin] Total admins: {len(admins)}")
        for a in admins:
            print(f"  - {a.email} ({a.name}, ID: {a.id})")
        print()
    finally:
        if close_db:
            db.close()


def main():
    if len(sys.argv) < 2:
        print("Usage:")
        print("  python -m app.scripts.make_admin <email>     Grant admin role to user")
        print("  python -m app.scripts.make_admin --list      List all current admins")
        sys.exit(1)

    arg = sys.argv[1].strip()
    if arg == "--list":
        list_admins()
    else:
        success = promote_to_admin(arg)
        sys.exit(0 if success else 1)


if __name__ == "__main__":
    main()
