import hashlib
import html
import logging
import secrets
import smtplib
import ssl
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
    status: str = "success",
) -> None:
    db.add(
        ActivityLog(
            user_id=user_id,
            project_id=project_id,
            action=action,
            details=details[:500],
            status="failed" if status == "failed" else "success",
        )
    )


class EmailNotConfiguredError(RuntimeError):
    """Raised when SMTP settings are missing or incomplete."""


class EmailDeliveryError(RuntimeError):
    """Raised when SMTP connection, TLS, auth, or send fails."""


def validate_smtp_config() -> None:
    if not settings.smtp_host.strip():
        raise EmailNotConfiguredError(
            "SMTP_HOST is not configured. Password reset emails cannot be sent yet."
        )
    if not settings.smtp_from.strip() or "@" not in settings.smtp_from:
        raise EmailNotConfiguredError("SMTP_FROM must be a valid verified sender email address.")
    if not (1 <= int(settings.smtp_port) <= 65535):
        raise EmailNotConfiguredError("SMTP_PORT must be between 1 and 65535.")
    if settings.smtp_username.strip() and not settings.smtp_password:
        raise EmailNotConfiguredError("SMTP_PASSWORD is required when SMTP_USERNAME is set.")


def _open_smtp_connection() -> smtplib.SMTP:
    validate_smtp_config()
    host = settings.smtp_host.strip()
    port = int(settings.smtp_port)
    tls_context = ssl.create_default_context()
    try:
        if port == 465 and not settings.smtp_use_tls:
            server: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=12, context=tls_context)
        else:
            server = smtplib.SMTP(host, port, timeout=12)
            server.ehlo()
            if settings.smtp_use_tls:
                server.starttls(context=tls_context)
                server.ehlo()
        if settings.smtp_username.strip():
            server.login(settings.smtp_username.strip(), settings.smtp_password)
        return server
    except smtplib.SMTPAuthenticationError as exc:
        logger.error("SMTP authentication failed for host=%s user=%s", host, settings.smtp_username)
        raise EmailDeliveryError("SMTP authentication failed. Verify SMTP credentials.") from exc
    except (smtplib.SMTPException, ssl.SSLError, OSError) as exc:
        logger.error("SMTP connection error for host=%s port=%s: %s", host, port, type(exc).__name__)
        raise EmailDeliveryError(f"SMTP server connection failed ({type(exc).__name__}).") from exc


def test_smtp_connection() -> dict:
    """Verify SMTP configuration, TLS handshake, and authentication."""
    with _open_smtp_connection() as server:
        server.noop()
    return {
        "ok": True,
        "host": settings.smtp_host.strip(),
        "port": int(settings.smtp_port),
        "tls": bool(settings.smtp_use_tls),
    }


def send_transactional_email(
    to_email: str,
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
    *,
    raise_on_error: bool = True,
) -> bool:
    """Send transactional email via verified SMTP. Never logs sensitive reset tokens."""
    recipient_domain = to_email.split("@")[-1] if "@" in to_email else "unknown"
    if not settings.smtp_enabled:
        logger.warning(
            "Transactional email skipped (SMTP not configured): to_domain=%s subject=%s",
            recipient_domain,
            subject,
        )
        if raise_on_error:
            raise EmailNotConfiguredError(
                "Password reset email service (SMTP) is not configured on this server."
            )
        return False

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.smtp_from.strip()
    msg["To"] = to_email
    msg.set_content(body_text)
    if body_html:
        msg.add_alternative(body_html, subtype="html")

    try:
        with _open_smtp_connection() as server:
            server.send_message(msg)
        logger.info("Transactional email delivered: to_domain=%s subject=%s", recipient_domain, subject)
        return True
    except EmailDeliveryError:
        if raise_on_error:
            raise
        return False
    except (smtplib.SMTPException, ssl.SSLError, OSError) as exc:
        logger.error("SMTP send failed: to_domain=%s error=%s", recipient_domain, type(exc).__name__)
        if raise_on_error:
            raise EmailDeliveryError(f"Failed to send email ({type(exc).__name__}).") from exc
        return False


def build_password_reset_email(reset_link: str, recipient_name: str = "Developer") -> tuple[str, str, str]:
    safe_name = html.escape(recipient_name or "Developer")
    safe_link = html.escape(reset_link, quote=True)
    subject = "Reset your Codz account password"
    plain_text = (
        f"Hi {recipient_name or 'Developer'},\n\n"
        "We received a request to reset the password for your Codz Online Compiler account.\n\n"
        f"Reset your password using this single-use link (expires in 15 minutes):\n{reset_link}\n\n"
        "Security notice: Codz will never ask for your Gmail or external email password. "
        "If you did not request this password reset, you can safely ignore this email.\n\n"
        "- Codz Online Compiler"
    )
    body_html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#090c14;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#111625;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:24px 28px;border-bottom:1px solid #1e293b;background:linear-gradient(135deg,#111827,#171e35);">
          <div style="display:inline-block;padding:6px 10px;border-radius:8px;background:#4f46e5;color:#ffffff;font-weight:700;font-size:13px;letter-spacing:0.4px;">&lt;/&gt; CODZ</div>
          <span style="margin-left:10px;font-size:14px;color:#94a3b8;font-weight:600;">Java &amp; Python Online Compiler</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#ffffff;">Reset your password</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi {safe_name},</p>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#cbd5e1;">
            We received a request to reset your Codz password. Click the button below to choose a new password.
            This single-use link expires in <strong style="color:#ffffff;">15 minutes</strong>.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
            <tr><td style="border-radius:10px;background:#4f46e5;">
              <a href="{safe_link}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">Reset Password</a>
            </td></tr>
          </table>
          <p style="margin:0 0 8px;font-size:12px;color:#94a3b8;">Or copy and paste this link into your browser:</p>
          <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#38bdf8;">{safe_link}</p>
          <div style="padding:14px 16px;border-radius:10px;background:#0b0f19;border:1px solid #1e293b;font-size:12px;line-height:1.5;color:#94a3b8;">
            <strong style="color:#e2e8f0;">Security Notice:</strong> This link works once and automatically signs out older sessions after you reset your password. If you did not request this, you can safely ignore this message.
          </div>
        </td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #1e293b;font-size:12px;color:#64748b;">
          Codz Online Compiler &bull; Secure Java 21 &amp; Python 3 Workspace
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""
    return subject, plain_text, body_html


def build_verification_email(verify_link: str, recipient_name: str = "Developer") -> tuple[str, str, str]:
    safe_name = html.escape(recipient_name or "Developer")
    safe_link = html.escape(verify_link, quote=True)
    subject = "Verify your Codz account email"
    plain_text = (
        f"Hi {recipient_name or 'Developer'},\n\n"
        "Welcome to Codz! Confirm your email address by opening:\n"
        f"{verify_link}\n\n"
        "This verification link expires in 24 hours.\n\n"
        "- Codz Online Compiler"
    )
    body_html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#090c14;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#111625;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:24px 28px;border-bottom:1px solid #1e293b;background:linear-gradient(135deg,#111827,#171e35);">
          <div style="display:inline-block;padding:6px 10px;border-radius:8px;background:#4f46e5;color:#ffffff;font-weight:700;font-size:13px;">&lt;/&gt; CODZ</div>
          <span style="margin-left:10px;font-size:14px;color:#94a3b8;font-weight:600;">Java &amp; Python Online Compiler</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 12px;font-size:22px;color:#ffffff;">Verify your email address</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi {safe_name},</p>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#cbd5e1;">Click below to verify your email address for your Codz cloud workspace.</p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
            <tr><td style="border-radius:10px;background:#10b981;">
              <a href="{safe_link}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">Verify Email</a>
            </td></tr>
          </table>
          <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#38bdf8;">{safe_link}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""
    return subject, plain_text, body_html
