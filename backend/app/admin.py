"""Administrator RBAC endpoints: platform overview, user management, file inspection, security controls, and audit logs."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .auth import _issue_auth_token, record_admin_audit, require_admin
from .config import get_settings
from .database import get_db
from .docx_utils import extract_docx_preview_text, is_docx_path
from .models import ActivityLog, AdminAuditLog, AuthEvent, AuthToken, ExecutionLog, FileNode, Project, User, UserSession
from .projects import _read_node_content, _read_node_raw_bytes
from .schemas import (
    ActivityLogOut,
    AdminAuditLogOut,
    AdminAuthEventOut,
    AdminDailyExecBucketOut,
    AdminDashboardResponse,
    AdminExecutionOut,
    AdminFileContentOut,
    AdminForcePasswordRequest,
    AdminPlatformStatsOut,
    AdminProjectNodeOut,
    AdminProjectOverviewOut,
    AdminSecurityActionResponse,
    AdminUserDetailResponse,
    AdminUserOut,
    AdminUserUpdateRequest,
    ProjectSummaryOut,
    SessionOut,
)
from .security import (
    EmailDeliveryError,
    EmailNotConfiguredError,
    build_password_reset_email,
    client_ip,
    hash_token,
    log_activity,
    send_transactional_email,
    validate_smtp_config,
    verify_csrf,
)
from .storage import get_storage_backend

router = APIRouter(prefix="/api/admin", tags=["admin"])
settings = get_settings()


def _serialize_audit_row(row: AdminAuditLog) -> AdminAuditLogOut:
    return AdminAuditLogOut(
        id=row.id,
        admin_user_id=row.admin_user_id,
        admin_username=row.admin_username,
        action=row.action,
        target_user_id=row.target_user_id,
        target_username=row.target_username,
        target_project_id=row.target_project_id,
        target_file_path=row.target_file_path,
        details=row.details,
        ip_address=row.ip_address,
        result=getattr(row, "result", "success") or "success",
        created_at=row.created_at,
    )


def _enrich_users(db: Session, users: list[User]) -> list[AdminUserOut]:
    if not users:
        return []

    user_ids = [u.id for u in users]
    now = datetime.now(timezone.utc)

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

    file_counts = dict(
        db.query(Project.user_id, func.count(FileNode.id))
        .join(FileNode, FileNode.project_id == Project.id)
        .filter(Project.user_id.in_(user_ids), FileNode.is_folder.is_(False))
        .group_by(Project.user_id)
        .all()
    )

    exec_counts = dict(
        db.query(ExecutionLog.user_id, func.count(ExecutionLog.id))
        .filter(ExecutionLog.user_id.in_(user_ids), ExecutionLog.outcome != "infra_error")
        .group_by(ExecutionLog.user_id)
        .all()
    )

    pending_resets = {
        uid
        for (uid,) in (
            db.query(AuthToken.user_id)
            .filter(
                AuthToken.user_id.in_(user_ids),
                AuthToken.purpose == "reset_password",
                AuthToken.used_at.is_(None),
                AuthToken.expires_at > now,
            )
            .distinct()
            .all()
        )
    }

    active_sessions = dict(
        db.query(UserSession.user_id, func.count(UserSession.id))
        .filter(
            UserSession.user_id.in_(user_ids),
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
        .group_by(UserSession.user_id)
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
                file_count=int(file_counts.get(u.id, 0)),
                execution_count=int(exec_counts.get(u.id, 0)),
                must_change_password=bool(getattr(u, "must_change_password", False)),
                password_changed_at=getattr(u, "password_changed_at", None),
                password_reset_pending=(u.id in pending_resets),
                active_session_count=int(active_sessions.get(u.id, 0)),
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
    total_files = db.query(func.count(FileNode.id)).filter(FileNode.is_folder.is_(False)).scalar() or 0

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

    audit_rows = (
        db.query(AdminAuditLog)
        .order_by(AdminAuditLog.created_at.desc())
        .limit(80)
        .all()
    )

    return AdminDashboardResponse(
        stats=AdminPlatformStatsOut(
            total_users=int(total_users),
            active_users=int(active_users),
            disabled_users=int(disabled_users),
            admin_users=int(admin_users),
            total_projects=int(total_projects),
            java_projects=int(java_projects),
            python_projects=int(python_projects),
            total_files=int(total_files),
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
        audit_logs=[_serialize_audit_row(r) for r in audit_rows],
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
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    record_admin_audit(
        db,
        admin_user=admin_user,
        action="user_viewed",
        target_user=target,
        details=f"Viewed account details for @{target.username}",
        ip_address=client_ip(request),
    )
    db.commit()

    enriched_user = _enrich_users(db, [target])[0]
    now = datetime.now(timezone.utc)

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
    active_sessions = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == target.id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
        .order_by(UserSession.last_seen_at.desc())
        .limit(20)
        .all()
    )
    target_audits = (
        db.query(AdminAuditLog)
        .filter(
            or_(
                AdminAuditLog.target_user_id == target.id,
                AdminAuditLog.admin_user_id == target.id,
            )
        )
        .order_by(AdminAuditLog.created_at.desc())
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
        active_sessions=[
            SessionOut(
                id=s.id,
                user_agent=s.user_agent,
                ip_address=s.ip_address,
                created_at=s.created_at,
                last_seen_at=s.last_seen_at,
                expires_at=s.expires_at,
                is_current=False,
            )
            for s in active_sessions
        ],
        audit_logs=[_serialize_audit_row(a) for a in target_audits],
    )


@router.get("/users/{user_id}/projects/{project_id}/nodes", response_model=list[AdminProjectNodeOut])
def inspect_user_project_nodes(
    user_id: str,
    project_id: str,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == target.id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    record_admin_audit(
        db,
        admin_user=admin_user,
        action="user_projects_viewed",
        target_user=target,
        target_project_id=project.id,
        details=f"Listed files for project '{project.name}' owned by @{target.username}",
        ip_address=client_ip(request),
    )
    db.commit()

    nodes = db.query(FileNode).filter(FileNode.project_id == project.id).all()
    ordered = sorted(nodes, key=lambda n: (not n.is_folder, n.path.lower()))
    return [
        AdminProjectNodeOut(
            id=n.id,
            project_id=n.project_id,
            name=n.name,
            path=n.path,
            is_folder=bool(n.is_folder),
            size_bytes=int(
                n.content_size_bytes
                if n.content_size_bytes is not None
                else len((n.content or "").encode("utf-8"))
            )
            if not n.is_folder
            else 0,
            updated_at=n.updated_at,
        )
        for n in ordered
    ]


@router.get("/users/{user_id}/projects/{project_id}/files/{node_id}/content", response_model=AdminFileContentOut)
def inspect_user_file_content(
    user_id: str,
    project_id: str,
    node_id: str,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    project = db.query(Project).filter(Project.id == project_id, Project.user_id == target.id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    node = (
        db.query(FileNode)
        .filter(FileNode.id == node_id, FileNode.project_id == project.id, FileNode.is_folder.is_(False))
        .first()
    )
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    storage = get_storage_backend()
    if is_docx_path(node.path):
        raw_bytes = _read_node_raw_bytes(storage, target.id, node)
        content = extract_docx_preview_text(raw_bytes)
        size_bytes = len(raw_bytes)
    else:
        content = _read_node_content(storage, target.id, node)
        size_bytes = int(
            node.content_size_bytes
            if node.content_size_bytes is not None
            else len(content.encode("utf-8"))
        )

    record_admin_audit(
        db,
        admin_user=admin_user,
        action="user_file_viewed",
        target_user=target,
        target_project_id=project.id,
        target_file_path=node.path,
        details=f"Inspected '{node.path}' in '{project.name}' (@{target.username})",
        ip_address=client_ip(request),
    )
    db.commit()

    return AdminFileContentOut(
        id=node.id,
        project_id=project.id,
        project_name=project.name,
        language=project.language,
        name=node.name,
        path=node.path,
        size_bytes=size_bytes,
        updated_at=node.updated_at,
        content=content,
    )


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user_access(
    user_id: str,
    body: AdminUserUpdateRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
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
    ip = client_ip(request)

    if body.is_active is not None and bool(target.is_active) != body.is_active:
        target.is_active = body.is_active
        status_label = "active" if body.is_active else "disabled"
        changes.append(f"status={status_label}")
        if not body.is_active:
            db.query(UserSession).filter(
                UserSession.user_id == target.id,
                UserSession.revoked_at.is_(None),
            ).update({"revoked_at": now}, synchronize_session=False)
        record_admin_audit(
            db,
            admin_user=admin_user,
            action="user_status_changed",
            target_user=target,
            details=f"{'Activated' if body.is_active else 'Disabled'} account @{target.username}",
            ip_address=ip,
        )

    if body.role is not None and (target.role or "user") != body.role:
        old_role = target.role or "user"
        target.role = body.role
        changes.append(f"role={body.role}")
        record_admin_audit(
            db,
            admin_user=admin_user,
            action="user_role_changed",
            target_user=target,
            details=f"Changed @{target.username} role from {old_role} to {body.role}",
            ip_address=ip,
        )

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


@router.post("/users/{user_id}/security/trigger-reset", response_model=AdminSecurityActionResponse)
def admin_trigger_password_reset(
    user_id: str,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if not target.email:
        raise HTTPException(status_code=400, detail="This user does not have a registered email address.")

    ip = client_ip(request)
    try:
        validate_smtp_config()
    except EmailNotConfiguredError as exc:
        record_admin_audit(
            db,
            admin_user=admin_user,
            action="password_reset_triggered",
            target_user=target,
            details=f"Password reset email failed for @{target.username} (SMTP not configured)",
            ip_address=ip,
            result="failed",
        )
        db.commit()
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    now = datetime.now(timezone.utc)
    db.query(AuthToken).filter(
        AuthToken.user_id == target.id,
        AuthToken.purpose == "reset_password",
        AuthToken.used_at.is_(None),
    ).update({"used_at": now}, synchronize_session=False)
    db.commit()

    reset_tok = _issue_auth_token(db, target, "reset_password", ttl_minutes=15)
    reset_link = f"{settings.frontend_url.rstrip('/')}/?reset_token={reset_tok}"
    subj, text_body, html_body = build_password_reset_email(reset_link, target.name)
    try:
        send_transactional_email(target.email, subj, text_body, html_body, raise_on_error=True)
    except (EmailNotConfiguredError, EmailDeliveryError) as exc:
        tok_hash = hash_token(reset_tok)
        db.query(AuthToken).filter(AuthToken.token_hash == tok_hash).update(
            {"used_at": datetime.now(timezone.utc)}, synchronize_session=False
        )
        record_admin_audit(
            db,
            admin_user=admin_user,
            action="password_reset_triggered",
            target_user=target,
            details=f"Password reset email delivery failed for @{target.username}",
            ip_address=ip,
            result="failed",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Unable to deliver reset email right now: {exc}",
        )

    record_admin_audit(
        db,
        admin_user=admin_user,
        action="password_reset_triggered",
        target_user=target,
        details=f"Sent password reset email to @{target.username} (valid 15 min)",
        ip_address=ip,
    )
    log_activity(db, target.id, "password_reset", "Administrator initiated password reset instructions")
    db.commit()
    return AdminSecurityActionResponse(
        status="reset_sent",
        message=f"Password reset instructions sent to {target.email}.",
        user=_enrich_users(db, [target])[0],
    )


@router.post("/users/{user_id}/security/force-password-change", response_model=AdminSecurityActionResponse)
def admin_force_password_change(
    user_id: str,
    body: AdminForcePasswordRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    target.must_change_password = bool(body.required)
    target.updated_at = datetime.now(timezone.utc)
    record_admin_audit(
        db,
        admin_user=admin_user,
        action="force_password_change_set",
        target_user=target,
        details=f"{'Required' if body.required else 'Cleared'} password update on next login for @{target.username}",
        ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(target)
    return AdminSecurityActionResponse(
        status="updated",
        message=(
            f"@{target.username} will be required to update their password on next login."
            if body.required
            else f"Cleared forced password update for @{target.username}."
        ),
        user=_enrich_users(db, [target])[0],
    )


@router.post("/users/{user_id}/security/revoke-sessions", response_model=AdminSecurityActionResponse)
def admin_revoke_user_sessions(
    user_id: str,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    verify_csrf(request)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if target.id == admin_user.id:
        raise HTTPException(status_code=400, detail="Use Security & Sessions in your profile to sign out other devices safely.")

    now = datetime.now(timezone.utc)
    revoked_count = (
        db.query(UserSession)
        .filter(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
        .update({"revoked_at": now}, synchronize_session=False)
    )
    record_admin_audit(
        db,
        admin_user=admin_user,
        action="sessions_revoked",
        target_user=target,
        details=f"Revoked {revoked_count} active session(s) for @{target.username}",
        ip_address=client_ip(request),
    )
    log_activity(db, target.id, "session_revoked", "All active sessions revoked by administrator")
    db.commit()
    return AdminSecurityActionResponse(
        status="revoked",
        message=f"Revoked {revoked_count} active session(s) for @{target.username}.",
        user=_enrich_users(db, [target])[0],
    )
