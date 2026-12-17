import hashlib
import logging
import secrets
import smtplib
import threading
import time
from collections import defaultdict, deque
from email.message import EmailMessage
from typing import Optional

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import get_settings
from .models import ActivityLog

logger = logging.getLogger("codz.security")
settings = get_settings()

_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


def reset_rate_limits() -> None:
    """Test helper to clear rate-limit buckets."""
    with _rate_lock:
        _rate_buckets.clear()


def check_rate_limit(bucket_key: str, max_requests: int, window_seconds: int) -> None:
    now = time.monotonic()
    cutoff = now - window_seconds
    with _rate_lock:
        q = _rate_buckets[bucket_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a moment and try again.",
            )
        q.append(now)


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_csrf(request: Request) -> None:
    """Enforce Double-Submit CSRF verification on state-changing cookie-authenticated requests."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    session_cookie = request.cookies.get(settings.cookie_name)
    # If authenticated via Authorization header without session cookie, CSRF does not apply
    if not session_cookie:
        return
    csrf_cookie = request.cookies.get(settings.csrf_cookie_name)
    csrf_header = request.headers.get("x-csrf-token")
    if not csrf_cookie or not csrf_header or not secrets.compare_digest(csrf_cookie, csrf_header):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF validation failed. Please refresh and try again.",
        )


def log_activity(
    db: Session,
    user_id: str,
    action: str,
    details: str,
    project_id: Optional[str] = None,
) -> None:
    db.add(
        ActivityLog(
            user_id=user_id,
            project_id=project_id,
            action=action,
            details=details[:500],
        )
    )


def send_transactional_email(to_email: str, subject: str, body_text: str) -> bool:
    """Send email via SMTP if configured; otherwise log securely to server journal."""
    if not settings.smtp_enabled:
        logger.info("[DEV/NO-SMTP EMAIL] to=%s subject=%s body=%s", to_email, subject, body_text)
        return False

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.smtp_from
    msg["To"] = to_email
    msg.set_content(body_text)

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
        if settings.smtp_use_tls:
            server.starttls()
        if settings.smtp_username:
            server.login(settings.smtp_username, settings.smtp_password)
        server.send_message(msg)
    return True
