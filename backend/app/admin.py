"""Administrator RBAC endpoints: platform overview, user management, login history, and telemetry."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .auth import require_admin
from .database import get_db
from .models import ActivityLog, AuthEvent, ExecutionLog, FileNode, Project, User, UserSession
from .schemas import (
    ActivityLogOut,
    AdminAuthEventOut,
    AdminDailyExecBucketOut,
    AdminDashboardResponse,
    AdminExecutionOut,
    AdminPlatformStatsOut,
    AdminProjectOverviewOut,
    AdminUserDetailResponse,
    AdminUserOut,
    AdminUserUpdateRequest,
    ProjectSummaryOut,
)
from .security import log_activity

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _enrich_users(db: Session, users: list[User]) -> list[AdminUserOut]:
    if not users:
        return []

    user_ids = [u.id for u in users]

    proj_rows = (
        db.query(Project.user_id, Project.language, func.count(Project.id))
        .filter(Project.user_id.in_(user_ids))
        .group_by(Project.user_id, Project.language)
        .all()
    )
    proj_map: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])  # total, java, python
    for uid, lang, cnt in proj_rows:
        proj_map[uid][0] += int(cnt)
        if lang == "java":
            proj_map[uid][1] += int(cnt)
        elif lang == "python":
            proj_map[uid][2] += int(cnt)

    exec_counts = dict(
        db.query(ExecutionLog.user_id, func.count(ExecutionLog.id))
        .filter(ExecutionLog.user_id.in_(user_ids), ExecutionLog.outcome != "infra_error")
        .group_by(ExecutionLog.user_id)
        .all()
    )

    last_logins = dict(
        db.query(AuthEvent.user_id, func.max(AuthEvent.created_at))
        .filter(
            AuthEvent.user_id.in_(user_ids),
            AuthEvent.success.is_(True),
            AuthEvent.event_type.in_(("login", "google_login")),
        )
        .group_by(AuthEvent.user_id)
        .all()
    )

    last_acts = dict(
        db.query(ActivityLog.user_id, func.max(ActivityLog.created_at))
        .filter(ActivityLog.user_id.in_(user_ids))
        .group_by(ActivityLog.user_id)
        .all()
    )

    out: list[AdminUserOut] = []
    for u in users:
        tot_p, java_p, py_p = proj_map.get(u.id, [0, 0, 0])
        out.append(
            AdminUserOut(
                id=u.id,
                name=u.name,
                username=u.username,
                email=u.email,
                role="admin" if (u.role or "user") == "admin" else "user",
                is_active=bool(u.is_active),
                email_verified=bool(u.email_verified),
                auth_provider=u.auth_provider,
                project_count=tot_p,
                java_projects=java_p,
                python_projects=py_p,
                execution_count=int(exec_counts.get(u.id, 0)),
                last_login_at=last_logins.get(u.id),
                last_activity_at=last_acts.get(u.id),
                created_at=u.created_at,
                updated_at=u.updated_at,
            )
        )
    return out


def _dt_sort_key(val) -> float:
    if val is None:
        return 0.0
    if isinstance(val, str):
        try:
            val = datetime.fromisoformat(val.replace("Z", "+00:00"))
        except ValueError:
            return 0.0
    if val.tzinfo is None:
        return val.replace(tzinfo=timezone.utc).timestamp()
    return val.timestamp()


def _build_user_list(
    db: Session,
    *,
    search: str = "",
    role: str = "all",
    account_status: str = "all",
    sort_by: str = "created_at",
    page: int = 1,
    limit: int = 50,
) -> tuple[list[AdminUserOut], int]:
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

    total_matching = query.count()
    all_matched = query.order_by(User.created_at.desc()).all()
    enriched = _enrich_users(db, all_matched)

    if sort_by == "name":
        enriched.sort(key=lambda u: u.name.lower())
    elif sort_by == "projects":
        enriched.sort(key=lambda u: u.project_count, reverse=True)
    elif sort_by == "last_login":
        enriched.sort(key=lambda u: _dt_sort_key(u.last_login_at), reverse=True)
    elif sort_by == "last_activity":
        enriched.sort(key=lambda u: _dt_sort_key(u.last_activity_at), reverse=True)

    start = (page - 1) * limit
    return enriched[start : start + limit], total_matching


@router.get("/dashboard", response_model=AdminDashboardResponse)
def get_admin_dashboard(
    search: str = Query(default="", max_length=120),
    role: Literal["all", "user", "admin"] = Query(default="all"),
    account_status: Literal["all", "active", "disabled"] = Query(default="all"),
    sort_by: Literal["created_at", "name", "projects", "last_login", "last_activity"] = Query(default="created_at"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=5, le=200),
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

    total_executions = (
        db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.outcome != "infra_error").scalar() or 0
    )
    python_executions = (
        db.query(func.count(ExecutionLog.id))
        .filter(ExecutionLog.language == "python", ExecutionLog.outcome != "infra_error")
        .scalar()
        or 0
    )
    java_executions = (
        db.query(func.count(ExecutionLog.id))
        .filter(ExecutionLog.language == "java", ExecutionLog.outcome != "infra_error")
        .scalar()
        or 0
    )
    failed_executions = (
        db.query(func.count(ExecutionLog.id))
        .filter(ExecutionLog.exit_code != 0, ExecutionLog.outcome != "infra_error")
        .scalar()
        or 0
    )
    infra_failures = (
        db.query(func.count(ExecutionLog.id)).filter(ExecutionLog.outcome == "infra_error").scalar() or 0
    )

    cutoff_24h = datetime.now(timezone.utc) - timedelta(hours=24)
    executions_last_24h = (
        db.query(func.count(ExecutionLog.id))
        .filter(ExecutionLog.created_at >= cutoff_24h, ExecutionLog.outcome != "infra_error")
        .scalar()
        or 0
    )

    recent_reg_rows = db.query(User).order_by(User.created_at.desc()).limit(8).all()
    recent_registrations = _enrich_users(db, recent_reg_rows)

    users, total_matching = _build_user_list(
        db,
        search=search,
        role=role,
        account_status=account_status,
        sort_by=sort_by,
        page=page,
        limit=limit,
    )

    recent_exec_rows = (
        db.query(ExecutionLog, User.username)
        .outerjoin(User, ExecutionLog.user_id == User.id)
        .order_by(ExecutionLog.created_at.desc())
        .limit(30)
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
            outcome=getattr(ex, "outcome", "completed") or "completed",
            duration_ms=ex.duration_ms,
            created_at=ex.created_at,
        )
        for ex, uname in recent_exec_rows
    ]

    recent_auth_rows = (
        db.query(AuthEvent, User.username)
        .outerjoin(User, AuthEvent.user_id == User.id)
        .order_by(AuthEvent.created_at.desc())
        .limit(50)
        .all()
    )
    recent_auth_events = [
        AdminAuthEventOut(
            id=ev.id,
            user_id=ev.user_id,
            username=uname,
            email=ev.email,
            event_type=ev.event_type,
            success=bool(ev.success),
            ip_address=ev.ip_address,
            user_agent=ev.user_agent,
            failure_reason=ev.failure_reason,
            created_at=ev.created_at,
        )
        for ev, uname in recent_auth_rows
    ]

    proj_rows = (
        db.query(Project, User.name, User.username)
        .join(User, Project.user_id == User.id)
        .order_by(Project.updated_at.desc())
        .limit(100)
        .all()
    )
    proj_ids = [p.id for p, _, _ in proj_rows]
    node_counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    if proj_ids:
        for pid, is_f, cnt in (
            db.query(FileNode.project_id, FileNode.is_folder, func.count(FileNode.id))
            .filter(FileNode.project_id.in_(proj_ids))
            .group_by(FileNode.project_id, FileNode.is_folder)
            .all()
        ):
            node_counts[pid][1 if is_f else 0] += int(cnt)

    projects_overview = [
        AdminProjectOverviewOut(
            id=p.id,
            name=p.name,
            language=p.language,
            owner_id=p.user_id,
            owner_name=owner_name,
            owner_username=owner_username,
            file_count=node_counts[p.id][0],
            folder_count=node_counts[p.id][1],
            created_at=p.created_at,
            updated_at=p.updated_at,
        )
        for p, owner_name, owner_username in proj_rows
    ]

    # 14-day platform execution chart (UTC daily buckets)
    today_utc = datetime.now(timezone.utc).date()
    start_14 = today_utc - timedelta(days=13)
    day_counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # py, java
    series_rows = (
        db.query(ExecutionLog)
        .filter(
            ExecutionLog.created_at >= datetime(start_14.year, start_14.month, start_14.day, tzinfo=timezone.utc),
            ExecutionLog.outcome != "infra_error",
        )
        .all()
    )
    for ex in series_rows:
        dk = ex.created_at.date().isoformat()
        day_counts[dk][1 if ex.language == "java" else 0] += 1
    execution_series = [
        AdminDailyExecBucketOut(
            date=(start_14 + timedelta(days=i)).isoformat(),
            label=(start_14 + timedelta(days=i)).strftime("%d %b"),
            python_count=day_counts[(start_14 + timedelta(days=i)).isoformat()][0],
            java_count=day_counts[(start_14 + timedelta(days=i)).isoformat()][1],
        )
        for i in range(14)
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
            infra_failures=int(infra_failures),
            executions_last_24h=int(executions_last_24h),
        ),
        recent_registrations=recent_registrations,
        users=users,
        total_users_matching=int(total_matching),
        recent_executions=recent_executions,
        recent_auth_events=recent_auth_events,
        projects_overview=projects_overview,
        execution_series=execution_series,
    )


@router.get("/users", response_model=list[AdminUserOut])
def list_users(
    search: str = Query(default="", max_length=120),
    role: Literal["all", "user", "admin"] = Query(default="all"),
    account_status: Literal["all", "active", "disabled"] = Query(default="all"),
    sort_by: Literal["created_at", "name", "projects", "last_login", "last_activity"] = Query(default="created_at"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=5, le=200),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    rows, _ = _build_user_list(
        db,
        search=search,
        role=role,
        account_status=account_status,
        sort_by=sort_by,
        page=page,
        limit=limit,
    )
    return rows


@router.get("/users/{user_id}/details", response_model=AdminUserDetailResponse)
def get_user_details(
    user_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    enriched_user = _enrich_users(db, [target])[0]

    projs = db.query(Project).filter(Project.user_id == target.id).order_by(Project.updated_at.desc()).all()
    proj_ids = [p.id for p in projs]
    counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    if proj_ids:
        for pid, is_f, cnt in (
            db.query(FileNode.project_id, FileNode.is_folder, func.count(FileNode.id))
            .filter(FileNode.project_id.in_(proj_ids))
            .group_by(FileNode.project_id, FileNode.is_folder)
            .all()
        ):
            counts[pid][1 if is_f else 0] += int(cnt)

    projects_out = [
        ProjectSummaryOut(
            id=p.id,
            name=p.name,
            language=p.language,
            entry_file=p.entry_file,
            file_count=counts[p.id][0],
            folder_count=counts[p.id][1],
            created_at=p.created_at,
            updated_at=p.updated_at,
        )
        for p in projs
    ]

    auth_rows = (
        db.query(AuthEvent)
        .filter(
            or_(
                AuthEvent.user_id == target.id,
                func.lower(func.coalesce(AuthEvent.email, "")) == (target.email or "").lower(),
            )
        )
        .order_by(AuthEvent.created_at.desc())
        .limit(50)
        .all()
    )
    login_history = [
        AdminAuthEventOut(
            id=ev.id,
            user_id=ev.user_id,
            username=target.username,
            email=ev.email,
            event_type=ev.event_type,
            success=bool(ev.success),
            ip_address=ev.ip_address,
            user_agent=ev.user_agent,
            failure_reason=ev.failure_reason,
            created_at=ev.created_at,
        )
        for ev in auth_rows
    ]

    acts = (
        db.query(ActivityLog)
        .filter(ActivityLog.user_id == target.id)
        .order_by(ActivityLog.created_at.desc())
        .limit(40)
        .all()
    )
    execs = (
        db.query(ExecutionLog)
        .filter(ExecutionLog.user_id == target.id)
        .order_by(ExecutionLog.created_at.desc())
        .limit(30)
        .all()
    )

    return AdminUserDetailResponse(
        user=enriched_user,
        projects=projects_out,
        login_history=login_history,
        has_login_history=len(login_history) > 0,
        recent_activity=[ActivityLogOut.model_validate(a) for a in acts],
        recent_executions=[
            AdminExecutionOut(
                id=ex.id,
                actor_type=ex.actor_type,
                username=target.username,
                language=ex.language,
                mode=ex.mode,
                exit_code=ex.exit_code,
                outcome=getattr(ex, "outcome", "completed") or "completed",
                duration_ms=ex.duration_ms,
                created_at=ex.created_at,
            )
            for ex in execs
        ],
    )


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

    return _enrich_users(db, [target])[0]
