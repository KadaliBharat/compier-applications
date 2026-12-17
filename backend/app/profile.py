import re
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from .auth import _clear_auth_cookies, get_current_auth, get_current_user, verify_password
from .database import get_db
from .models import ActivityLog, FileNode, Project, User, UserSession
from .schemas import (
    ActivityLogOut,
    DashboardResponse,
    DeleteAccountRequest,
    ProfileStatsOut,
    ProfileUpdateRequest,
    ProjectSummaryOut,
    SessionOut,
    UserOut,
)
from .security import log_activity
from .storage import build_user_prefix, get_storage_backend

router = APIRouter(prefix="/api/profile", tags=["profile"])

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{2,40}$")


@router.get("/dashboard", response_model=DashboardResponse)
def get_dashboard(
    auth_ctx: tuple[User, Optional[UserSession]] = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    user, current_session = auth_ctx
    projects = (
        db.query(Project)
        .filter(Project.user_id == user.id)
        .order_by(Project.updated_at.desc())
        .all()
    )

    project_ids = [p.id for p in projects]
    counts_by_project: dict[str, tuple[int, int]] = {}
    if project_ids:
        rows = (
            db.query(FileNode.project_id, FileNode.is_folder, func.count(FileNode.id))
            .filter(FileNode.project_id.in_(project_ids))
            .group_by(FileNode.project_id, FileNode.is_folder)
            .all()
        )
        for pid, is_folder, cnt in rows:
            f_cnt, d_cnt = counts_by_project.get(pid, (0, 0))
            if is_folder:
                d_cnt += cnt
            else:
                f_cnt += cnt
            counts_by_project[pid] = (f_cnt, d_cnt)

    summaries: list[ProjectSummaryOut] = []
    total_files = 0
    total_folders = 0
    java_projects = 0
    python_projects = 0

    for p in projects:
        f_cnt, d_cnt = counts_by_project.get(p.id, (0, 0))
        total_files += f_cnt
        total_folders += d_cnt
        if p.language == "java":
            java_projects += 1
        elif p.language == "python":
            python_projects += 1
        summaries.append(
            ProjectSummaryOut(
                id=p.id,
                name=p.name,
                language=p.language,
                entry_file=p.entry_file,
                file_count=f_cnt,
                folder_count=d_cnt,
                created_at=p.created_at,
                updated_at=p.updated_at,
            )
        )

    recent_activity = (
        db.query(ActivityLog)
        .filter(ActivityLog.user_id == user.id)
        .order_by(ActivityLog.created_at.desc())
        .limit(30)
        .all()
    )

    now = datetime.now(timezone.utc)
    sessions = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
        .order_by(UserSession.last_seen_at.desc())
        .limit(20)
        .all()
    )

    last_saved_project = projects[0].name if projects else None
    last_active_at = recent_activity[0].created_at if recent_activity else (projects[0].updated_at if projects else user.created_at)

    return DashboardResponse(
        user=UserOut.model_validate(user),
        stats=ProfileStatsOut(
            total_projects=len(projects),
            java_projects=java_projects,
            python_projects=python_projects,
            total_files=total_files,
            total_folders=total_folders,
            last_saved_project=last_saved_project,
            last_active_at=last_active_at,
        ),
        projects=summaries,
        recent_activity=[ActivityLogOut.model_validate(a) for a in recent_activity],
        active_sessions=[
            SessionOut(
                id=s.id,
                user_agent=s.user_agent,
                ip_address=s.ip_address,
                created_at=s.created_at,
                last_seen_at=s.last_seen_at,
                expires_at=s.expires_at,
                is_current=bool(current_session and s.id == current_session.id),
            )
            for s in sessions
        ],
    )


@router.patch("", response_model=UserOut)
def update_profile(
    body: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    changed: list[str] = []
    if body.name is not None:
        current_user.name = body.name.strip()
        changed.append("name")

    if body.username is not None:
        uname = body.username.strip().lower()
        if not USERNAME_RE.match(uname):
            raise HTTPException(
                status_code=400,
                detail="Username must be 2-40 characters using letters, numbers, or underscores.",
            )
        conflict = db.query(User).filter(User.username == uname, User.id != current_user.id).first()
        if conflict:
            raise HTTPException(status_code=409, detail="Username is already taken")
        current_user.username = uname
        changed.append("username")

    if body.profession is not None:
        current_user.profession = body.profession.strip()
        changed.append("profession")

    if body.avatar_url is not None:
        val = body.avatar_url.strip()
        if val and not (val.startswith("https://") or val.startswith("http://") or val.startswith("data:image/")):
            raise HTTPException(status_code=400, detail="Avatar must be an http(s) URL or image data URL")
        current_user.avatar_url = val or None
        changed.append("avatar")

    current_user.updated_at = datetime.now(timezone.utc)
    if changed:
        log_activity(db, current_user.id, "profile_updated", f"Updated {', '.join(changed)}")
    db.commit()
    db.refresh(current_user)
    return UserOut.model_validate(current_user)


@router.post("/sessions/{session_id}/revoke")
def revoke_session(
    session_id: str,
    auth_ctx: tuple[User, Optional[UserSession]] = Depends(get_current_auth),
    db: Session = Depends(get_db),
):
    user, _ = auth_ctx
    sess = db.query(UserSession).filter(UserSession.id == session_id, UserSession.user_id == user.id).first()
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    sess.revoked_at = datetime.now(timezone.utc)
    log_activity(db, user.id, "session_revoked", f"Revoked session from {sess.ip_address}")
    db.commit()
    return {"status": "revoked"}


@router.delete("")
def delete_account(
    body: DeleteAccountRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if body.confirmation.strip() != "DELETE":
        raise HTTPException(status_code=400, detail='Type "DELETE" to confirm account deletion')

    if current_user.password_hash:
        if not body.password or not verify_password(body.password, current_user.password_hash):
            raise HTTPException(status_code=403, detail="Password verification failed")

    uid = current_user.id
    db.delete(current_user)
    db.commit()
    try:
        storage = get_storage_backend()
        storage.delete_prefix(build_user_prefix(uid))
    except Exception:
        pass
    _clear_auth_cookies(response)
    return {"status": "account_deleted"}
