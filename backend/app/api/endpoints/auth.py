from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import or_

from app.core.config import settings
from app.core.deps import get_db, get_current_user
from app.core.security import (
    hash_password,
    verify_password,
    create_access_token,
    generate_reset_token,
)
from app.models.user import User
from app.schemas.auth import (
    UserRegister,
    UserLogin,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    ResetPasswordRequest,
    UserResponse,
    UserUpdate,
    ChangePasswordRequest,
    TokenResponse,
)

router = APIRouter(tags=["Authentication"])


def _build_user_response(user: User) -> UserResponse:
    return UserResponse(
        id=str(user.id),
        name=user.name,
        email=user.email,
        phone=user.phone,
        role=user.role,
        is_active=bool(getattr(user, "is_active", True)),
        badge_number=getattr(user, "badge_number", None),
        station=getattr(user, "station", None),
        push_token=user.push_token,
        created_at=user.created_at,
    )


@router.post(
    "/auth/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new Traveller or Family Guardian account",
)
@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    include_in_schema=False,
)
def register(
    payload: UserRegister,
    db: Session = Depends(get_db),
):
    """Register a new user or family guardian account. Rejects public police/operator/admin registration."""
    requested_role = (payload.role or "user").strip().lower()
    is_configured_admin = bool(
        payload.email and payload.email.lower() in [e.lower() for e in settings.ADMIN_EMAILS]
    )

    if requested_role in ("police", "operator"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Police and operator accounts cannot be created through public registration.",
        )

    if requested_role == "admin" and not is_configured_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator accounts cannot be created through public registration.",
        )

    if requested_role not in ("user", "traveller", "family", "admin"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid account role requested.",
        )

    if payload.email:
        existing_email = db.query(User).filter(User.email == payload.email).first()
        if existing_email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this email already exists.",
            )

    if payload.phone:
        existing_phone = db.query(User).filter(User.phone == payload.phone).first()
        if existing_phone:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this phone number already exists.",
            )

    hashed_pw = hash_password(payload.password)

    if is_configured_admin:
        user_role = "admin"
    elif requested_role == "family":
        user_role = "family"
    else:
        user_role = "user"

    user = User(
        name=payload.name,
        email=payload.email,
        phone=payload.phone,
        password_hash=hashed_pw,
        role=user_role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(
        data={"sub": str(user.id), "role": user.role, "name": user.name}
    )
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        user=_build_user_response(user),
    )


@router.post(
    "/auth/login",
    response_model=TokenResponse,
    status_code=status.HTTP_200_OK,
    summary="Authenticate and receive a JWT access token",
)
@router.post(
    "/login",
    response_model=TokenResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
def login(
    payload: UserLogin,
    db: Session = Depends(get_db),
):
    """Authenticate via email or phone and password."""
    ident = payload.identifier
    user = (
        db.query(User)
        .filter(or_(User.email == ident, User.phone == ident))
        .first()
    )

    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if hasattr(user, "is_active") and not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account has been deactivated. Please contact an administrator.",
        )

    token = create_access_token(
        data={"sub": str(user.id), "role": user.role, "name": user.name}
    )
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        user=_build_user_response(user),
    )


@router.post(
    "/auth/forgot-password",
    response_model=ForgotPasswordResponse,
    status_code=status.HTTP_200_OK,
    summary="Request a password reset token",
)
def forgot_password(
    payload: ForgotPasswordRequest,
    db: Session = Depends(get_db),
):
    """Generate a password reset token for an account."""
    ident = payload.identifier
    user = (
        db.query(User)
        .filter(or_(User.email == ident, User.phone == ident))
        .first()
    )

    if not user or (hasattr(user, "is_active") and not user.is_active):
        return ForgotPasswordResponse(
            message="If an account matches that identifier, password reset instructions have been issued.",
            reset_token=None,
        )

    token = generate_reset_token()
    user.reset_token = token
    user.reset_token_expires_at = datetime.now(timezone.utc) + timedelta(hours=1)
    db.commit()

    return ForgotPasswordResponse(
        message="If an account matches that identifier, password reset instructions have been issued.",
        reset_token=token,
    )


@router.post(
    "/auth/reset-password",
    status_code=status.HTTP_200_OK,
    summary="Reset password using a valid reset token",
)
def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
):
    """Reset account password using the provided reset token."""
    user = db.query(User).filter(User.reset_token == payload.reset_token).first()

    exp = user.reset_token_expires_at.replace(tzinfo=timezone.utc) if (user and user.reset_token_expires_at and user.reset_token_expires_at.tzinfo is None) else (user.reset_token_expires_at if user else None)
    if not user or not user.reset_token_expires_at or exp < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset token.",
        )

    if hasattr(user, "is_active") and not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account has been deactivated.",
        )

    user.password_hash = hash_password(payload.new_password)
    user.reset_token = None
    user.reset_token_expires_at = None
    db.commit()

    return {"message": "Password successfully reset. You may now log in with your new password."}


@router.get(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get current authenticated user profile",
)
@router.get(
    "/users/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get current user details",
)
@router.get(
    "/auth/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
def get_me(
    current_user: User = Depends(get_current_user),
):
    """Retrieve the currently logged-in user profile."""
    return _build_user_response(current_user)


@router.put(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Update current authenticated user profile",
)
@router.patch(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Patch current user profile",
)
@router.patch(
    "/users/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Update user details",
)
@router.put(
    "/auth/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
def update_me(
    payload: UserUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update profile fields for the currently logged-in user. Role changes are forbidden."""
    if payload.role is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Users cannot modify their own role.",
        )

    if payload.email is not None and payload.email != current_user.email:
        if payload.email:
            duplicate = db.query(User).filter(User.email == payload.email, User.id != current_user.id).first()
            if duplicate:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="That email address is already in use.",
                )
        current_user.email = payload.email or current_user.email

    if payload.phone is not None and payload.phone != current_user.phone:
        if payload.phone:
            duplicate = db.query(User).filter(User.phone == payload.phone, User.id != current_user.id).first()
            if duplicate:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="That phone number is already in use.",
                )
        current_user.phone = payload.phone or current_user.phone

    if payload.name is not None:
        current_user.name = payload.name

    if payload.push_token is not None:
        current_user.push_token = payload.push_token

    db.commit()
    db.refresh(current_user)
    return _build_user_response(current_user)


@router.post(
    "/users/me/change-password",
    status_code=status.HTTP_200_OK,
    summary="Change account password",
)
@router.post(
    "/auth/change-password",
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Safely change account password by verifying the current password."""
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    current_user.password_hash = hash_password(payload.new_password)
    current_user.reset_token = None
    current_user.reset_token_expires_at = None
    db.commit()

    return {"message": "Password changed successfully."}
