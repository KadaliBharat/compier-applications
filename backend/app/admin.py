"""Administrator RBAC endpoints: platform overview, user management, and execution stats."""

from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .auth import require_admin
from .database import get_db
from .models import ExecutionLog, Project, User, UserSession
from .schemas import (
    AdminDashboardResponse,
    AdminExecutionOut,
    AdminPlatformStatsOut,
    AdminUserOut,
    AdminUserUpdateRequest,
)
from .security import log_activity

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _build_user_list(
    db: Session,
    *,
    search: str = "",
    role: str = "all",
    account_status: str = "all",
) -> list[AdminUserOut]:
    query = db.query(User)
    clean_search = search.strip().lower()
    if clean_search:
        pattern = f"%{clean_search}%"
        query = query.filter(
            or_(
                func.lower(User.name).like(pattern),
                func.lower(User.username).like(pattern),
                func.lower(func.coalesce(User.email, "")).like(pattern),
            )
        )
    if role in ("user", "admin"):
        query = query.filter(User.role == role)
    if account_status == "active":
        query = query.filter(User.is_active.is_(True))
    elif account_status == "disabled":
        query = query.filter(User.is_active.is_(False))

    users = query.order_by(User.created_at.desc()).limit(250).all()
    if not users:
        return []

    user_ids = [u.id for u in users]
    proj_counts = dict(
        db.query(Project.user_id, func.count(Project.id))
        .filter(Project.user_id.in_(user_ids))
        .group_by(Project.user_id)
        .all()
    )
    exec_counts = dict(
        db.query(ExecutionLog.user_id, func.count(ExecutionLog.id))
        .filter(ExecutionLog.user_id.in_(user_ids))
        .group_by(ExecutionLog.user_id)
        .all()
    )

    return [
        AdminUserOut(
            id=u.id,
            name=u.name,
            username=u.username,
            email=u.email,
            role="admin" if (u.role or "user") == "admin" else "user",
            is_active=bool(u.is_active),
            email_verified=bool(u.email_verified),
            auth_provider=u.auth_provider,
            project_count=int(proj_counts.get(u.id, 0)),
            execution_count=int(exec_counts.get(u.id, 0)),
            created_at=u.created_at,
            updated_at=u.updated_at,
        )
        for u in users
    ]


@router.get("/dashboard", response_model=AdminDashboardResponse)
def get_admin_dashboard(
    search: str = Query(default="", max_length=120),
    role: Literal["all", "user", "admin"] = Query(default="all"),
    account_status: Literal["all", "active", "disabled"] = Query(default="all"),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    total_users = db.query(func.count(User.id)).scalar() or 0
    active_users = db.query(func.count(User.id)).filter(User.is_active.is_(True)).scalar() or 0
    disabled_users = total_users - active_users
    admin_users = db.query(func.count(User.id)).filter(User.role == "admin").scalar() or 0

    total_projects = db.query(func.count(Project.id)).scalar() or 0
    java_projects = db.query(func.count(Project.id)).filter(Project.language == "java").scalar() or 0
    python_projects = db.query(func.count(Project.id)).filter(Project.language == "python").scalar() or 0

    total_executions = db.query(func.count(ExecutionLog.id)).scalar() or 0
    python_executions = db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.language == "python").scalar() or 0
    java_executions = db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.language == "java").scalar() or 0
    failed_executions = db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.exit_code != 0).scalar() or 0

    cutoff_24h = datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() - 86400, tz=timezone.utc)
    executions_last_24h = (
        db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.created_at >= cutoff_24h).scalar() or 0
    )

    recent_reg_rows = db.query(User).order_by(User.created_at.desc()).limit(8).all()
    reg_ids = [u.id for u in recent_reg_rows]
    reg_proj_counts = (
        dict(
            db.query(Project.user_id, func.count(Project.id))
            .filter(Project.user_id.in_(reg_ids))
            .group_by(Project.user_id)
            .all()
        )
        if reg_ids
        else {}
    )
    recent_registrations = [
        AdminUserOut(
            id=u.id,
            name=u.name,
            username=u.username,
            email=u.email,
            role="admin" if (u.role or "user") == "admin" else "user",
            is_active=bool(u.is_active),
            email_verified=bool(u.email_verified),
            auth_provider=u.auth_provider,
            project_count=int(reg_proj_counts.get(u.id, 0)),
            execution_count=0,
            created_at=u.created_at,
            updated_at=u.updated_at,
        )
        for u in recent_reg_rows
    ]

    users = _build_user_list(db, search=search, role=role, account_status=account_status)

    recent_exec_rows = (
        db.query(ExecutionLog, User.username)
        .outerjoin(User, ExecutionLog.user_id == User.id)
        .order_by(ExecutionLog.created_at.desc())
        .limit(20)
        .all()
    )
    recent_executions = [
        AdminExecutionOut(
            id=ex.id,
            actor_type=ex.actor_type,
            username=uname,
            language=ex.language,
            mode=ex.mode,
            exit_code=ex.exit_code,
            duration_ms=ex.duration_ms,
            created_at=ex.created_at,
        )
        for ex, uname in recent_exec_rows
    ]

    return AdminDashboardResponse(
        stats=AdminPlatformStatsOut(
            total_users=int(total_users),
            active_users=int(active_users),
            disabled_users=int(disabled_users),
            admin_users=int(admin_users),
            total_projects=int(total_projects),
            java_projects=int(java_projects),
            python_projects=int(python_projects),
            total_executions=int(total_executions),
            python_executions=int(python_executions),
            java_executions=int(java_executions),
            failed_executions=int(failed_executions),
            executions_last_24h=int(executions_last_24h),
        ),
        recent_registrations=recent_registrations,
        users=users,
        recent_executions=recent_executions,
    )


@router.get("/users", response_model=list[AdminUserOut])
def list_users(
    search: str = Query(default="", max_length=120),
    role: Literal["all", "user", "admin"] = Query(default="all"),
    account_status: Literal["all", "active", "disabled"] = Query(default="all"),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return _build_user_list(db, search=search, role=role, account_status=account_status)


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user_access(
    user_id: str,
    body: AdminUserUpdateRequest,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if target.id == admin_user.id:
        if body.is_active is False:
            raise HTTPException(status_code=400, detail="You cannot deactivate your own admin account.")
        if body.role is not None and body.role != "admin":
            raise HTTPException(status_code=400, detail="You cannot remove your own admin privileges.")

    changes: list[str] = []
    now = datetime.now(timezone.utc)

    if body.is_active is not None and bool(target.is_active) != body.is_active:
        target.is_active = body.is_active
        changes.append(f"status={'active' if body.is_active else 'disabled'}")
        if not body.is_active:
            db.query(UserSession).filter(
                UserSession.user_id == target.id,
                UserSession.revoked_at.is_(None),
            ).update({"revoked_at": now}, synchronize_session=False)

    if body.role is not None and (target.role or "user") != body.role:
        target.role = body.role
        changes.append(f"role={body.role}")

    if changes:
        target.updated_at = now
        log_activity(
            db,
            admin_user.id,
            "admin_user_updated",
            f"Updated @{target.username}: {', '.join(changes)}",
        )
        db.commit()
        db.refresh(target)

    proj_cnt = db.query(func.count(Project.id)).filter(Project.user_id == target.id).scalar() or 0
    exec_cnt = db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.user_id == target.id).scalar() or 0
    return AdminUserOut(
        id=target.id,
        name=target.name,
        username=target.username,
        email=target.email,
        role="admin" if (target.role or "user") == "admin" else "user",
        is_active=bool(target.is_active),
        email_verified=bool(target.email_verified),
        auth_provider=target.auth_provider,
        project_count=int(proj_cnt),
        execution_count=int(exec_cnt),
        created_at=target.created_at,
        updated_at=target.updated_at,
    )
