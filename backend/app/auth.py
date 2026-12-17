import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlencode

import bcrypt
import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import get_settings
from .database import get_db
from .models import FileNode, Project, User
from .schemas import (
    AuthResponse,
    EmailLoginRequest,
    EmailRegisterRequest,
    QuickLoginRequest,
    QuickRegisterRequest,
    UpgradeAccountRequest,
    UserOut,
)
from .templates import JAVA_STARTER_FILES, PYTHON_STARTER_FILES

router = APIRouter(prefix="/api/auth", tags=["auth"])
security = HTTPBearer(auto_error=False)
settings = get_settings()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.access_token_expire_minutes)
    payload = {"sub": user_id, "exp": expire}
    return jwt.encode(payload, settings.secret_key, algorithm=settings.algorithm)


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
    """Create starter Python and Java practice projects for a new user."""
    starter_specs = [
        ("Python Practice", "python", "main.py", PYTHON_STARTER_FILES),
        ("Java Practice", "java", "src/Main.java", JAVA_STARTER_FILES),
    ]
    for proj_name, lang, entry, items in starter_specs:
        project = Project(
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
            db.add(
                FileNode(
                    project_id=project.id,
                    path=item["path"],
                    name=node_name,
                    is_folder=item["is_folder"],
                    content=item["content"],
                )
            )
    db.commit()


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        payload = jwt.decode(credentials.credentials, settings.secret_key, algorithms=[settings.algorithm])
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    except jwt.PyJWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = jwt.decode(credentials.credentials, settings.secret_key, algorithms=[settings.algorithm])
        user_id = payload.get("sub")
        if not user_id:
            return None
        return db.query(User).filter(User.id == user_id).first()
    except jwt.PyJWTError:
        return None


@router.get("/providers")
def auth_providers():
    return {
        "email_password": True,
        "quick_account": True,
        "guest_mode": settings.allow_guest_execution,
        "google_oauth": settings.google_oauth_enabled,
    }


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register_with_email(body: EmailRegisterRequest, db: Session = Depends(get_db)):
    normalized_email = body.email.strip().lower()
    if db.query(User).filter(User.email == normalized_email).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists")

    uname = unique_username(db, normalized_email.split("@")[0])
    user = User(
        name=body.name.strip(),
        username=uname,
        email=normalized_email,
        password_hash=hash_password(body.password),
        profession=(body.profession or "Learner").strip(),
        auth_provider="email",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    seed_starter_projects(db, user)

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/login", response_model=AuthResponse)
def login_with_email(body: EmailLoginRequest, db: Session = Depends(get_db)):
    normalized_email = body.email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/quick-register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register_quick_account(body: QuickRegisterRequest, db: Session = Depends(get_db)):
    """Create a saved cloud workspace account WITHOUT email or password."""
    requested = body.username.strip().lower() if body.username else body.name
    cleaned = slugify_username(requested)
    if body.username and db.query(User).filter(User.username == cleaned).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username is already taken")

    uname = unique_username(db, cleaned)
    user = User(
        name=body.name.strip(),
        username=uname,
        email=None,
        password_hash=None,
        profession=(body.profession or "Learner").strip(),
        auth_provider="quick",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    seed_starter_projects(db, user)

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/quick-login", response_model=AuthResponse)
def login_quick_account(body: QuickLoginRequest, db: Session = Depends(get_db)):
    """Sign back into a quick username-only account (accounts created without email/password)."""
    uname = slugify_username(body.username)
    user = db.query(User).filter(User.username == uname).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Username not found")
    if user.auth_provider != "quick" or user.password_hash is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account requires email/password or Google sign-in",
        )
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/upgrade", response_model=UserOut)
def upgrade_quick_account(
    body: UpgradeAccountRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Attach an email and password to an existing quick account."""
    normalized_email = body.email.strip().lower()
    existing = db.query(User).filter(User.email == normalized_email, User.id != current_user.id).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already in use")

    current_user.email = normalized_email
    current_user.password_hash = hash_password(body.password)
    current_user.auth_provider = "email"
    db.commit()
    db.refresh(current_user)
    return UserOut.model_validate(current_user)


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return UserOut.model_validate(current_user)


# --- Google OAuth 2.0 Flow ---

@router.get("/google/login")
def google_login_redirect():
    if not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.",
        )
    state = jwt.encode(
        {"purpose": "google_oauth", "exp": datetime.now(timezone.utc) + timedelta(minutes=10)},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "access_type": "offline",
        "prompt": "select_account",
        "state": state,
    }
    url = f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"
    return {"auth_url": url}


@router.get("/google/callback")
async def google_callback(
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    frontend_base = settings.frontend_url.rstrip("/")
    if error or not code or not state:
        return RedirectResponse(f"{frontend_base}/?auth_error=google_cancelled")

    try:
        decoded = jwt.decode(state, settings.secret_key, algorithms=[settings.algorithm])
        if decoded.get("purpose") != "google_oauth":
            return RedirectResponse(f"{frontend_base}/?auth_error=invalid_state")
    except jwt.PyJWTError:
        return RedirectResponse(f"{frontend_base}/?auth_error=expired_state")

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
            return RedirectResponse(f"{frontend_base}/?auth_error=token_exchange_failed")
        access_token = token_resp.json().get("access_token")
        userinfo_resp = await client.get(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if userinfo_resp.status_code != 200:
            return RedirectResponse(f"{frontend_base}/?auth_error=userinfo_failed")
        info = userinfo_resp.json()

    google_sub = info.get("sub")
    email = (info.get("email") or "").strip().lower() or None
    name = info.get("name") or (email.split("@")[0] if email else "Google User")
    avatar_url = info.get("picture")

    user = db.query(User).filter(User.google_sub == google_sub).first()
    if not user and email:
        user = db.query(User).filter(User.email == email).first()
    if user:
        user.google_sub = google_sub
        if avatar_url:
            user.avatar_url = avatar_url
        db.commit()
    else:
        uname = unique_username(db, email.split("@")[0] if email else name)
        user = User(
            name=name,
            username=uname,
            email=email,
            password_hash=None,
            profession="Developer",
            auth_provider="google",
            google_sub=google_sub,
            avatar_url=avatar_url,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        seed_starter_projects(db, user)

    jwt_token = create_access_token(user.id)
    return RedirectResponse(f"{frontend_base}/?token={jwt_token}")
