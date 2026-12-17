import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlencode

import bcrypt
import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, WebSocket, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func
from sqlalchemy.orm import Session

from .config import get_settings
from .database import SessionLocal, get_db
from .models import AdminAuditLog, AuthEvent, AuthToken, FileNode, Project, User, UserSession, new_uuid
from .storage import StorageError, build_object_key, get_storage_backend
from .schemas import (
    AuthResponse,
    ChangePasswordRequest,
    EmailLoginRequest,
    EmailRegisterRequest,
    ForgotPasswordRequest,
    ResetPasswordRequest,
    UserOut,
    VerifyEmailRequest,
)
from .security import (
    EmailDeliveryError,
    EmailNotConfiguredError,
    build_password_reset_email,
    build_verification_email,
    check_rate_limit,
    client_ip,
    hash_token,
    log_activity,
    send_transactional_email,
    validate_smtp_config,
    verify_csrf,
)
from .templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES

router = APIRouter(prefix="/api/auth", tags=["auth"])
security = HTTPBearer(auto_error=False)
settings = get_settings()

OAUTH_STATE_COOKIE = "codz_oauth_state"
_oauth_nonce_lock = threading.Lock()
_consumed_oauth_nonces: dict[str, float] = {}


def _consume_oauth_nonce_once(nonce: str) -> bool:
    """Prevent state/nonce replay within its 10-minute lifetime."""
    now = time.monotonic()
    with _oauth_nonce_lock:
        expired = [k for k, exp_ts in _consumed_oauth_nonces.items() if exp_ts < now]
        for k in expired:
            _consumed_oauth_nonces.pop(k, None)
        if nonce in _consumed_oauth_nonces:
            return False
        _consumed_oauth_nonces[nonce] = now + 700.0
        return True


def _record_auth_event(
    db: Session,
    *,
    user_id: Optional[str],
    email: Optional[str],
    event_type: str,
    success: bool,
    request: Request,
    failure_reason: Optional[str] = None,
) -> None:
    """Persist structured login/logout/failed-login audit entry without passwords or tokens."""
    db.add(
        AuthEvent(
            user_id=user_id,
            email=(email or "").strip().lower()[:255] or None,
            event_type=event_type,
            success=bool(success),
            ip_address=client_ip(request),
            user_agent=(request.headers.get("user-agent") or "Unknown")[:255],
            failure_reason=failure_reason[:120] if failure_reason else None,
        )
    )


def record_admin_audit(
    db: Session,
    *,
    admin_user: Optional[User],
    action: str,
    target_user: Optional[User] = None,
    target_project_id: Optional[str] = None,
    target_file_path: Optional[str] = None,
    details: str = "",
    ip_address: str = "unknown",
    result: str = "success",
) -> None:
    """Persist administrative audit event without passwords, hashes, tokens, or cookies."""
    db.add(
        AdminAuditLog(
            admin_user_id=admin_user.id if admin_user else None,
            admin_username=admin_user.username if admin_user else "system",
            action=action[:64],
            target_user_id=target_user.id if target_user else None,
            target_username=target_user.username if target_user else None,
            target_project_id=target_project_id,
            target_file_path=target_file_path[:512] if target_file_path else None,
            details=(details or "")[:512],
            ip_address=(ip_address or "unknown")[:64],
            result="failed" if result == "failed" else "success",
        )
    )


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def slugify_username(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", raw.strip().lower()).strip("_")
    return cleaned[:40] or "coder"


def unique_username(db: Session, base: str) -> str:
    candidate = slugify_username(base)
    if not db.query(User).filter(User.username == candidate).first():
        return candidate
    for _ in range(10):
        suffix = secrets.token_hex(2)
        attempt = f"{candidate[:34]}_{suffix}"
        if not db.query(User).filter(User.username == attempt).first():
            return attempt
    return f"coder_{secrets.token_hex(4)}"


def seed_starter_projects(db: Session, user: User) -> None:
    """Create starter Python and Java practice projects for a newly registered user."""
    starter_specs = [
        ("Python Practice", "python", "main.py", PYTHON_STARTER_FILES),
        ("Java Practice", "java", "src/Main.java", JAVA_STARTER_FILES),
    ]
    storage = get_storage_backend()
    uploaded_keys: list[str] = []
    try:
        for proj_name, lang, entry, items in starter_specs:
            project = Project(
                id=new_uuid(),
                user_id=user.id,
                name=proj_name,
                language=lang,
                entry_file=entry,
                notes=f"# {proj_name}\nUse this space for algorithm notes or problem statements.",
            )
            db.add(project)
            db.flush()
            for item in items:
                node_name = item["path"].rsplit("/", 1)[-1]
                node = FileNode(
                    id=new_uuid(),
                    project_id=project.id,
                    path=item["path"],
                    name=node_name,
                    is_folder=item["is_folder"],
                    content="",
                )
                if not item["is_folder"]:
                    key = build_object_key(user.id, project.id, node.id)
                    meta = storage.put_text(key, item["content"], content_type="text/plain; charset=utf-8")
                    uploaded_keys.append(meta.key)
                    node.object_key = meta.key
                    node.content_sha256 = meta.sha256
                    node.content_size_bytes = meta.size_bytes
                db.add(node)
        log_activity(db, user.id, "account_created", f"Created account @{user.username} with starter projects")
        db.commit()
    except StorageError as exc:
        db.rollback()
        for k in uploaded_keys:
            try:
                storage.delete(k)
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Storage error initializing starter projects: {exc}",
        )
    except Exception:
        db.rollback()
        for k in uploaded_keys:
            try:
                storage.delete(k)
            except Exception:
                pass
        raise


def _create_session_and_cookies(
    response: Response,
    request: Request,
    db: Session,
    user: User,
) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.access_token_expire_minutes)
    jti = secrets.token_urlsafe(24)

    session = UserSession(
        user_id=user.id,
        jti=jti,
        user_agent=(request.headers.get("user-agent") or "Unknown")[:255],
        ip_address=client_ip(request),
        expires_at=expires_at,
    )
    db.add(session)
    db.commit()

    jwt_token = jwt.encode(
        {"sub": user.id, "jti": jti, "exp": expires_at},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    csrf_token = secrets.token_urlsafe(24)
    max_age = settings.access_token_expire_minutes * 60

    response.set_cookie(
        key=settings.cookie_name,
        value=jwt_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=max_age,
        path="/",
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=max_age,
        path="/",
    )
    return jwt_token, csrf_token


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=settings.cookie_name, path="/")
    response.delete_cookie(key=settings.csrf_cookie_name, path="/")


def _issue_auth_token(db: Session, user: User, purpose: str, ttl_minutes: int = 30) -> str:
    raw = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    db.query(AuthToken).filter(
        AuthToken.user_id == user.id,
        AuthToken.purpose == purpose,
        AuthToken.used_at.is_(None),
    ).update({"used_at": now}, synchronize_session=False)

    db.add(
        AuthToken(
            user_id=user.id,
            token_hash=hash_token(raw),
            purpose=purpose,
            expires_at=now + timedelta(minutes=ttl_minutes),
        )
    )
    db.commit()
    return raw


def _resolve_user_from_token(token: str, db: Session) -> tuple[User, Optional[UserSession]]:
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.algorithm])
        user_id = payload.get("sub")
        jti = payload.get("jti")
        if not user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    except jwt.PyJWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if not getattr(user, "is_active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated. Contact an administrator.",
        )

    session_obj: Optional[UserSession] = None
    if jti:
        session_obj = db.query(UserSession).filter(UserSession.jti == jti, UserSession.user_id == user.id).first()
        if not session_obj or session_obj.revoked_at is not None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been revoked")
        if _ensure_utc(session_obj.expires_at) < datetime.now(timezone.utc):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
        session_obj.last_seen_at = datetime.now(timezone.utc)
        db.commit()
    return user, session_obj


def get_current_auth(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
    _: None = Depends(verify_csrf),
) -> tuple[User, Optional[UserSession]]:
    token = request.cookies.get(settings.cookie_name)
    if not token and credentials and credentials.credentials:
        token = credentials.credentials
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return _resolve_user_from_token(token, db)


def get_current_user(auth_ctx: tuple[User, Optional[UserSession]] = Depends(get_current_auth)) -> User:
    return auth_ctx[0]


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if (getattr(current_user, "role", "user") or "user") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges are required.",
        )
    return current_user


def ensure_bootstrap_admin(db: Optional[Session] = None) -> bool:
    """Idempotently provision the initial admin account from server env variables.
    Promotes a matching existing user without creating duplicates and never overwrites
    an existing admin password on restarts (sets initial password only if account is
    new or currently has no password_hash).
    """
    admin_email = (settings.bootstrap_admin_email or "").strip().lower()
    if not admin_email:
        return False

    owns_session = db is None
    sess = db or SessionLocal()
    try:
        matches = (
            sess.query(User)
            .filter(func.lower(User.email) == admin_email)
            .order_by(User.created_at.asc())
            .all()
        )
        if matches:
            # Prefer an already-admin row if legacy mixed-case duplicates ever existed
            existing = next((u for u in matches if (u.role or "user") == "admin"), matches[0])
            changed = False
            if (existing.email or "") != admin_email:
                # Only normalize casing when no other row owns the exact lowercase value
                if not any(u.id != existing.id and u.email == admin_email for u in matches):
                    existing.email = admin_email
                    changed = True
            if (existing.role or "user") != "admin":
                existing.role = "admin"
                changed = True
            if not existing.is_active:
                existing.is_active = True
                changed = True
            if not existing.email_verified:
                existing.email_verified = True
                changed = True
            raw_pwd = settings.bootstrap_admin_password or ""
            if not existing.password_hash and len(raw_pwd) >= 8:
                existing.password_hash = hash_password(raw_pwd)
                existing.password_changed_at = datetime.now(timezone.utc)
                existing.must_change_password = False
                if existing.auth_provider == "google":
                    existing.auth_provider = "email"
                changed = True
            if changed:
                log_activity(sess, existing.id, "admin_bootstrapped", "Promoted configured bootstrap admin")
                record_admin_audit(
                    sess,
                    admin_user=None,
                    action="admin_provisioned",
                    target_user=existing,
                    details=f"Promoted configured administrator @{existing.username}",
                )
                sess.commit()
            return changed

        raw_pwd = settings.bootstrap_admin_password or ""
        if len(raw_pwd) < 8:
            raise RuntimeError(
                "BOOTSTRAP_ADMIN_PASSWORD must be at least 8 characters when provisioning a new admin account."
            )
        admin_name = (settings.bootstrap_admin_name or "Platform Admin").strip()[:120] or "Platform Admin"
        now = datetime.now(timezone.utc)
        admin_user = User(
            name=admin_name,
            username=unique_username(sess, admin_email.split("@")[0]),
            email=admin_email,
            password_hash=hash_password(raw_pwd),
            password_changed_at=now,
            must_change_password=False,
            email_verified=True,
            role="admin",
            is_active=True,
            profession="Administrator",
            auth_provider="email",
        )
        sess.add(admin_user)
        sess.flush()
        record_admin_audit(
            sess,
            admin_user=None,
            action="admin_provisioned",
            target_user=admin_user,
            details=f"Bootstrapped administrator account @{admin_user.username}",
        )
        sess.commit()
        sess.refresh(admin_user)
        try:
            seed_starter_projects(sess, admin_user)
        except Exception:
            # Do not fail startup if optional storage for starter files is temporarily offline
            sess.rollback()
        return True
    finally:
        if owns_session:
            sess.close()


def get_user_from_websocket(websocket: WebSocket, db: Session) -> Optional[User]:
    token = websocket.cookies.get(settings.cookie_name)
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
    if not token:
        return None
    try:
        user, _ = _resolve_user_from_token(token, db)
        return user
    except HTTPException:
        return None


@router.get("/providers")
def auth_providers(request: Request, response: Response):
    csrf = request.cookies.get(settings.csrf_cookie_name)
    if not csrf:
        csrf = secrets.token_urlsafe(24)
        response.set_cookie(
            key=settings.csrf_cookie_name,
            value=csrf,
            httponly=False,
            secure=settings.cookie_secure,
            samesite=settings.cookie_samesite,
            max_age=settings.access_token_expire_minutes * 60,
            path="/",
        )
    return {
        "email_password": True,
        "guest_mode": True,
        "allow_guest_execution": settings.guest_execution_enabled,
        "google_oauth": settings.google_oauth_enabled,
        "smtp_configured": settings.smtp_enabled,
        "require_auth_for_execution": settings.require_auth_for_execution,
        "csrf_token": csrf,
    }


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register_with_email(body: EmailRegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    check_rate_limit(f"register:{client_ip(request)}", max_requests=10, window_seconds=300)
    normalized_email = body.email.strip().lower()
    if db.query(User).filter(func.lower(User.email) == normalized_email).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists")

    uname = unique_username(db, normalized_email.split("@")[0])
    user = User(
        name=body.name.strip(),
        username=uname,
        email=normalized_email,
        password_hash=hash_password(body.password),
        password_changed_at=datetime.now(timezone.utc),
        must_change_password=False,
        email_verified=False,
        role="user",
        is_active=True,
        profession=(body.profession or "Student / Developer").strip(),
        auth_provider="email",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    seed_starter_projects(db, user)

    verify_token = _issue_auth_token(db, user, "verify_email", ttl_minutes=60 * 24)
    verify_link = f"{settings.frontend_url.rstrip('/')}/?verify_token={verify_token}"
    v_subj, v_txt, v_html = build_verification_email(verify_link, user.name)
    send_transactional_email(
        normalized_email,
        v_subj,
        v_txt,
        v_html,
        raise_on_error=False,
    )

    _, csrf_token = _create_session_and_cookies(response, request, db, user)
    return AuthResponse(user=UserOut.model_validate(user), csrf_token=csrf_token)


@router.post("/login", response_model=AuthResponse)
def login_with_email(body: EmailLoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"login:{ip}", max_requests=15, window_seconds=300)

    normalized_email = body.email.strip().lower()
    candidates = (
        db.query(User)
        .filter(func.lower(User.email) == normalized_email)
        .order_by(User.is_active.desc(), User.created_at.asc())
        .all()
    )
    user = next((u for u in candidates if u.email == normalized_email), candidates[0] if candidates else None)
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        _record_auth_event(
            db,
            user_id=user.id if user else None,
            email=normalized_email,
            event_type="login_failed",
            success=False,
            request=request,
            failure_reason="Invalid credentials",
        )
        if user:
            log_activity(db, user.id, "login_failed", "Unsuccessful sign-in attempt", status="failed")
            if (user.role or "user") == "admin":
                record_admin_audit(
                    db,
                    admin_user=user,
                    action="admin_login",
                    target_user=user,
                    details="Failed administrator sign-in attempt",
                    ip_address=ip,
                    result="failed",
                )
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    if not getattr(user, "is_active", True):
        _record_auth_event(
            db,
            user_id=user.id,
            email=normalized_email,
            event_type="login_failed",
            success=False,
            request=request,
            failure_reason="Account disabled",
        )
        log_activity(db, user.id, "login_failed", "Sign-in blocked because account is deactivated", status="failed")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated. Contact an administrator.",
        )

    _record_auth_event(
        db,
        user_id=user.id,
        email=user.email,
        event_type="login",
        success=True,
        request=request,
    )
    if (user.role or "user") == "admin":
        record_admin_audit(
            db,
            admin_user=user,
            action="admin_login",
            target_user=user,
            details="Administrator signed in with email/password",
            ip_address=ip,
        )
    log_activity(db, user.id, "login", "Signed in to Codz")
    _, csrf_token = _create_session_and_cookies(response, request, db, user)
    return AuthResponse(user=UserOut.model_validate(user), csrf_token=csrf_token)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    auth_ctx: tuple[User, Optional[UserSession]] = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    user, session_obj = auth_ctx
    if session_obj:
        session_obj.revoked_at = datetime.now(timezone.utc)
    _record_auth_event(
        db,
        user_id=user.id,
        email=user.email,
        event_type="logout",
        success=True,
        request=request,
    )
    log_activity(db, user.id, "logout", "Signed out of Codz")
    db.commit()
    _clear_auth_cookies(response)
    return {"status": "logged_out"}


@router.post("/resend-verification")
def resend_verification(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    check_rate_limit(f"verify_send:{current_user.id}", max_requests=5, window_seconds=600)
    if not current_user.email:
        raise HTTPException(status_code=400, detail="No email address associated with this account")
    if current_user.email_verified:
        return {"message": "Email is already verified."}

    try:
        validate_smtp_config()
    except EmailNotConfiguredError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    token = _issue_auth_token(db, current_user, "verify_email", ttl_minutes=60 * 24)
    verify_link = f"{settings.frontend_url.rstrip('/')}/?verify_token={token}"
    v_subj, v_txt, v_html = build_verification_email(verify_link, current_user.name)
    try:
        send_transactional_email(current_user.email, v_subj, v_txt, v_html, raise_on_error=True)
    except (EmailNotConfiguredError, EmailDeliveryError) as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"message": "Verification email sent."}


@router.post("/verify-email")
def verify_email(body: VerifyEmailRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(f"verify_check:{client_ip(request)}", max_requests=20, window_seconds=300)
    tok_hash = hash_token(body.token.strip())
    rec = (
        db.query(AuthToken)
        .filter(AuthToken.token_hash == tok_hash, AuthToken.purpose == "verify_email")
        .first()
    )
    now = datetime.now(timezone.utc)
    if not rec or rec.used_at is not None or _ensure_utc(rec.expires_at) < now:
        raise HTTPException(status_code=400, detail="Invalid or expired verification token")

    user = db.query(User).filter(User.id == rec.user_id).first()
    if not user:
        raise HTTPException(status_code=400, detail="Invalid verification token")

    rec.used_at = now
    user.email_verified = True
    log_activity(db, user.id, "email_verified", f"Verified email {user.email}")
    db.commit()
    return {"status": "verified", "email_verified": True}


@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(f"forgot:{client_ip(request)}", max_requests=8, window_seconds=300)
    try:
        validate_smtp_config()
    except EmailNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )

    normalized_email = body.email.strip().lower()
    user = db.query(User).filter(func.lower(User.email) == normalized_email).first()
    if user:
        now = datetime.now(timezone.utc)
        db.query(AuthToken).filter(
            AuthToken.user_id == user.id,
            AuthToken.purpose == "reset_password",
            AuthToken.used_at.is_(None),
        ).update({"used_at": now}, synchronize_session=False)
        db.commit()

        reset_tok = _issue_auth_token(db, user, "reset_password", ttl_minutes=15)
        reset_link = f"{settings.frontend_url.rstrip('/')}/?reset_token={reset_tok}"
        subj, text_body, html_body = build_password_reset_email(reset_link, user.name)
        try:
            send_transactional_email(
                normalized_email,
                subj,
                text_body,
                html_body,
                raise_on_error=True,
            )
        except (EmailNotConfiguredError, EmailDeliveryError) as exc:
            # Invalidate un-sent token so a failed delivery cannot leave live tokens behind
            tok_hash = hash_token(reset_tok)
            db.query(AuthToken).filter(AuthToken.token_hash == tok_hash).update(
                {"used_at": datetime.now(timezone.utc)}, synchronize_session=False
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Unable to deliver reset email right now: {exc}",
            )
    # Generic response prevents email enumeration once SMTP availability is verified
    return {"message": "If an account with that email exists, password reset instructions have been sent."}


@router.post("/reset-password")
def reset_password(body: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(f"reset:{client_ip(request)}", max_requests=10, window_seconds=300)
    tok_hash = hash_token(body.token.strip())
    rec = (
        db.query(AuthToken)
        .filter(AuthToken.token_hash == tok_hash, AuthToken.purpose == "reset_password")
        .first()
    )
    now = datetime.now(timezone.utc)
    if not rec or rec.used_at is not None or _ensure_utc(rec.expires_at) < now:
        raise HTTPException(status_code=400, detail="Invalid or expired password reset token")

    user = db.query(User).filter(User.id == rec.user_id).first()
    if not user:
        raise HTTPException(status_code=400, detail="Invalid password reset token")

    rec.used_at = now
    user.password_hash = hash_password(body.new_password)
    user.password_changed_at = now
    user.must_change_password = False
    if user.auth_provider == "google":
        user.auth_provider = "email"
    # Revoke all existing sessions on password reset
    db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).update(
        {"revoked_at": now}, synchronize_session=False
    )
    log_activity(db, user.id, "password_reset", "Password reset completed")
    db.commit()
    return {"status": "password_reset_complete"}


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    auth_ctx: tuple[User, Optional[UserSession]] = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    user, current_session = auth_ctx
    if user.password_hash and not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    now = datetime.now(timezone.utc)
    user.password_hash = hash_password(body.new_password)
    user.password_changed_at = now
    user.must_change_password = False
    # Revoke other sessions while preserving current session
    q = db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
    if current_session:
        q = q.filter(UserSession.id != current_session.id)
    q.update({"revoked_at": now}, synchronize_session=False)
    log_activity(db, user.id, "password_changed", "Updated account password")
    db.commit()
    return {"status": "password_updated"}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return UserOut.model_validate(current_user)


# --- Google OAuth 2.0 Flow (Cookie-bound state + HttpOnly session cookies, no token in URL!) ---

@router.get("/google/login")
def google_login_redirect(response: Response):
    if not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in .env.",
        )
    nonce = secrets.token_urlsafe(24)
    state = jwt.encode(
        {"purpose": "google_oauth", "nonce": nonce, "exp": datetime.now(timezone.utc) + timedelta(minutes=10)},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    response.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=nonce,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=600,
        path="/api/auth/google",
    )
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "prompt": "select_account",
        "state": state,
        "nonce": nonce,
    }
    url = f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"
    return {"auth_url": url}


async def _verify_google_identity(
    client: httpx.AsyncClient,
    token_payload: dict,
    expected_nonce: str,
) -> tuple[Optional[dict], Optional[str]]:
    """Verify Google OAuth ID token claims (iss/aud/exp/nonce) and userinfo profile."""
    id_token = token_payload.get("id_token")
    access_token = token_payload.get("access_token")
    if not access_token:
        return None, "token_exchange_failed"

    verified_claims: Optional[dict] = None
    if id_token:
        ti_resp = await client.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"id_token": id_token},
        )
        if ti_resp.status_code != 200:
            return None, "invalid_id_token"
        verified_claims = ti_resp.json()
        aud = verified_claims.get("aud")
        iss = verified_claims.get("iss")
        exp_raw = verified_claims.get("exp")
        tok_nonce = verified_claims.get("nonce")
        if aud != settings.google_client_id:
            return None, "invalid_audience"
        if iss not in ("https://accounts.google.com", "accounts.google.com"):
            return None, "invalid_issuer"
        try:
            if int(exp_raw or 0) <= int(time.time()):
                return None, "expired_id_token"
        except (TypeError, ValueError):
            return None, "invalid_id_token"
        if tok_nonce and not secrets.compare_digest(str(tok_nonce), expected_nonce):
            return None, "invalid_nonce"

    userinfo_resp = await client.get(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    if userinfo_resp.status_code != 200:
        return None, "userinfo_failed"
    info = userinfo_resp.json()

    if verified_claims:
        if verified_claims.get("sub") and info.get("sub") and verified_claims["sub"] != info["sub"]:
            return None, "identity_mismatch"
        if "email_verified" in verified_claims:
            id_verified = str(verified_claims.get("email_verified")).lower() == "true"
            info["email_verified"] = bool(info.get("email_verified")) and id_verified
    return info, None


@router.get("/google/callback")
async def google_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    frontend_base = settings.frontend_url.rstrip("/")
    state_nonce_cookie = request.cookies.get(OAUTH_STATE_COOKIE)

    def _error_redirect(reason: str) -> RedirectResponse:
        resp = RedirectResponse(f"{frontend_base}/?auth_error={reason}")
        resp.delete_cookie(OAUTH_STATE_COOKIE, path="/api/auth/google")
        return resp

    if not settings.google_oauth_enabled:
        return _error_redirect("google_not_configured")

    if error:
        return _error_redirect("google_cancelled")
    if not code or not state or not state_nonce_cookie:
        return _error_redirect("invalid_state")

    try:
        decoded = jwt.decode(state, settings.secret_key, algorithms=[settings.algorithm])
        if decoded.get("purpose") != "google_oauth" or not secrets.compare_digest(
            decoded.get("nonce", ""), state_nonce_cookie
        ):
            return _error_redirect("invalid_state")
    except jwt.ExpiredSignatureError:
        return _error_redirect("expired_state")
    except jwt.PyJWTError:
        return _error_redirect("invalid_state")

    if not _consume_oauth_nonce_once(state_nonce_cookie):
        return _error_redirect("invalid_state")

    async with httpx.AsyncClient(timeout=15.0) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code != 200:
            return _error_redirect("token_exchange_failed")
        info, identity_err = await _verify_google_identity(client, token_resp.json(), state_nonce_cookie)
        if identity_err or not info:
            return _error_redirect(identity_err or "userinfo_failed")

    google_sub = info.get("sub")
    if not google_sub:
        return _error_redirect("userinfo_failed")
    email = (info.get("email") or "").strip().lower() or None
    email_verified = bool(info.get("email_verified", False))
    name = info.get("name") or (email.split("@")[0] if email else "Google User")
    avatar_url = info.get("picture")

    user = db.query(User).filter(User.google_sub == google_sub).first()
    if not user and email:
        existing_by_email = db.query(User).filter(User.email == email).first()
        if existing_by_email:
            # Never link an unverified Google email to an existing password/cloud account
            if not email_verified:
                return _error_redirect("email_not_verified")
            if existing_by_email.google_sub and existing_by_email.google_sub != google_sub:
                return _error_redirect("account_conflict")
            user = existing_by_email

    if user:
        if not getattr(user, "is_active", True):
            _record_auth_event(
                db,
                user_id=user.id,
                email=user.email,
                event_type="login_failed",
                success=False,
                request=request,
                failure_reason="Account disabled",
            )
            db.commit()
            return _error_redirect("account_disabled")
        user.google_sub = google_sub
        if email_verified:
            user.email_verified = True
        if avatar_url and not user.avatar_url:
            user.avatar_url = avatar_url
        _record_auth_event(
            db,
            user_id=user.id,
            email=user.email,
            event_type="google_login",
            success=True,
            request=request,
        )
        if (user.role or "user") == "admin":
            record_admin_audit(
                db,
                admin_user=user,
                action="admin_login",
                target_user=user,
                details="Administrator signed in via Google OAuth",
                ip_address=client_ip(request),
            )
        log_activity(db, user.id, "login", "Signed in via Google")
        db.commit()
    else:
        if not email or not email_verified:
            return _error_redirect("email_not_verified")
        uname = unique_username(db, email.split("@")[0] if email else name)
        user = User(
            name=name,
            username=uname,
            email=email,
            password_hash=None,
            email_verified=True,
            role="user",
            is_active=True,
            profession="Developer",
            auth_provider="google",
            google_sub=google_sub,
            avatar_url=avatar_url,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        seed_starter_projects(db, user)
        _record_auth_event(
            db,
            user_id=user.id,
            email=user.email,
            event_type="google_login",
            success=True,
            request=request,
        )
        db.commit()

    redirect_resp = RedirectResponse(f"{frontend_base}/")
    redirect_resp.delete_cookie(OAUTH_STATE_COOKIE, path="/api/auth/google")
    _create_session_and_cookies(redirect_resp, request, db, user)
    return redirect_resp
