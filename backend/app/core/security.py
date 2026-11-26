import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional
import bcrypt
import jwt

from app.core.config import settings


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt."""
    salt = bcrypt.gensalt(rounds=12)
    hashed = bcrypt.hashpw(password.encode("utf-8"), salt)
    return hashed.decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a bcrypt hash."""
    if not hashed_password:
        return False
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8"),
        )
    except Exception:
        return False


def create_access_token(
    data: Dict[str, Any],
    expires_delta: Optional[timedelta] = None,
) -> str:
    """Create a signed JWT access token with an expiration time."""
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    
    to_encode.update({"exp": expire, "iat": now})
    encoded_jwt = jwt.encode(
        to_encode,
        settings.JWT_SECRET,
        algorithm=settings.JWT_ALGORITHM,
    )
    return encoded_jwt


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    """Decode and validate a JWT access token."""
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
        )
        return payload
    except jwt.PyJWTError:
        return None


def generate_reset_token() -> str:
    """Generate a high-entropy URL-safe token for password reset."""
    return secrets.token_urlsafe(32)


def redact_secrets(text_or_url: Any, extra_secrets: Optional[Any] = None) -> str:
    """
    Redacts API keys, passwords, tokens, and query parameters from text, URLs, and error messages.
    Ensures secrets are never leaked into logs, console output, or API error payloads.
    """
    if text_or_url is None:
        return ""
    import re
    cleaned = str(text_or_url)
    # Redact common sensitive query parameters in URLs (key=..., api_key=..., token=..., secret=...)
    cleaned = re.sub(
        r"(?i)(key|api_key|apikey|token|access_token|secret|password|auth)=([^&\s\"'\\`]+)",
        r"\1=[REDACTED]",
        cleaned,
    )
    # Redact known secrets from settings if configured
    all_secrets = set()
    if extra_secrets:
        if isinstance(extra_secrets, str):
            extra_secrets = [extra_secrets]
        for s in extra_secrets:
            if s and isinstance(s, str) and len(s) > 4:
                all_secrets.add(s)
    for conf_secret in [
        getattr(settings, "TOMTOM_API_KEY", ""),
        getattr(settings, "OPENROUTESERVICE_API_KEY", ""),
        getattr(settings, "JWT_SECRET", ""),
        getattr(settings, "TWILIO_AUTH_TOKEN", ""),
    ]:
        if conf_secret and isinstance(conf_secret, str) and len(conf_secret) > 4:
            all_secrets.add(conf_secret)
    for sec in all_secrets:
        cleaned = cleaned.replace(sec, "[REDACTED]")
    return cleaned

