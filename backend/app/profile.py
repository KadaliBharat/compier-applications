import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone, tzinfo
from pathlib import PurePosixPath
from typing import Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from .auth import _clear_auth_cookies, get_current_auth, get_current_user, verify_password
from .database import get_db
from .models import ActivityLog, ExecutionLog, FileNode, Project, User, UserSession
from .schemas import (
    ActivityLogOut,
    CodingActivitySummaryOut,
    CodingBucketOut,
    DashboardResponse,
    DeleteAccountRequest,
    HeatmapDayOut,
    ProfileStatsOut,
    ProfileUpdateRequest,
    ProjectSummaryOut,
    SavedFileSummaryOut,
    SavedFolderSummaryOut,
    SessionOut,
    UserOut,
)
from .security import log_activity
from .storage import build_user_prefix, get_storage_backend

router = APIRouter(prefix="/api/profile", tags=["profile"])

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{2,40}$")


def _natural_tokens(text: str) -> tuple[tuple[int, object], ...]:
    parts = re.split(r"(\d+)", text.lower())
    return tuple((0, int(p)) if p.isdigit() else (1, p) for p in parts if p)


def _natural_path_key(path: str) -> tuple[tuple[tuple[int, object], ...], ...]:
    if not path:
        return ()
    return tuple(_natural_tokens(seg) for seg in path.split("/") if seg)
_IST_FALLBACK = timezone(timedelta(hours=5, minutes=30), name="Asia/Kolkata")


def _resolve_timezone(tz_name: Optional[str]) -> tuple[tzinfo, str]:
    cleaned = (tz_name or "").strip() or "Asia/Kolkata"
    try:
        return ZoneInfo(cleaned), cleaned
    except Exception:
        try:
            return ZoneInfo("Asia/Kolkata"), "Asia/Kolkata"
        except Exception:
            return _IST_FALLBACK, "Asia/Kolkata"


def _to_local(dt: datetime, tz_obj: tzinfo) -> datetime:
    utc_dt = dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return utc_dt.astimezone(tz_obj)


def _month_key(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def _build_coding_activity(
    db: Session,
    user: User,
    period: Literal["today", "7d", "30d", "1y", "all"],
    tz_name: Optional[str],
) -> CodingActivitySummaryOut:
    tz_obj, effective_tz = _resolve_timezone(tz_name)
    now_local = datetime.now(timezone.utc).astimezone(tz_obj)
    today_local = now_local.date()

    logs = (
        db.query(ExecutionLog)
        .filter(ExecutionLog.user_id == user.id, ExecutionLog.outcome != "infra_error")
        .order_by(ExecutionLog.created_at.asc())
        .all()
    )

    counts_by_day: dict[date, list[int]] = defaultdict(lambda: [0, 0, 0])  # [total, py, java]
    counts_by_hour_today: dict[int, list[int]] = defaultdict(lambda: [0, 0, 0])
    counts_by_month: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    earliest_day: Optional[date] = None

    for row in logs:
        local_dt = _to_local(row.created_at, tz_obj)
        d = local_dt.date()
        if earliest_day is None or d < earliest_day:
            earliest_day = d
        is_java = row.language == "java"
        counts_by_day[d][0] += 1
        counts_by_day[d][2 if is_java else 1] += 1

        mk = _month_key(d)
        counts_by_month[mk][0] += 1
        counts_by_month[mk][2 if is_java else 1] += 1

        if d == today_local:
            hr = local_dt.hour
            counts_by_hour_today[hr][0] += 1
            counts_by_hour_today[hr][2 if is_java else 1] += 1

    all_time_runs = len(logs)
    active_dates_sorted = sorted(counts_by_day.keys())
    total_active_days = len(active_dates_sorted)

    # Longest streak across recorded execution history
    longest_streak = 0
    run_streak = 0
    prev_day: Optional[date] = None
    for d in active_dates_sorted:
        if prev_day and (d - prev_day).days == 1:
            run_streak += 1
        else:
            run_streak = 1
        if run_streak > longest_streak:
            longest_streak = run_streak
        prev_day = d

    # Current streak up to today (or yesterday if no run yet today)
    active_set = set(active_dates_sorted)
    current_streak = 0
    cursor = today_local if today_local in active_set else (today_local - timedelta(days=1))
    while cursor in active_set:
        current_streak += 1
        cursor -= timedelta(days=1)

    # Rolling 53-week (371 days) contribution heatmap aligned cleanly
    heatmap_days: list[HeatmapDayOut] = []
    start_heat = today_local - timedelta(days=364)
    for offset in range(365):
        hd = start_heat + timedelta(days=offset)
        c = counts_by_day.get(hd, [0, 0, 0])[0]
        heatmap_days.append(HeatmapDayOut(date=hd.isoformat(), count=c))

    buckets: list[CodingBucketOut] = []
    period_runs = 0
    active_days_in_period = 0

    if period == "today":
        for hr in range(24):
            t_cnt, py_cnt, j_cnt = counts_by_hour_today.get(hr, [0, 0, 0])
            buckets.append(
                CodingBucketOut(
                    key=f"{hr:02d}:00",
                    label=f"{hr:02d}",
                    count=t_cnt,
                    python_count=py_cnt,
                    java_count=j_cnt,
                )
            )
            period_runs += t_cnt
        active_days_in_period = 1 if today_local in active_set else 0
        date_range_label = today_local.strftime("%d %b %Y")
    elif period in ("7d", "30d"):
        num_days = 7 if period == "7d" else 30
        start_d = today_local - timedelta(days=num_days - 1)
        for i in range(num_days):
            d = start_d + timedelta(days=i)
            t_cnt, py_cnt, j_cnt = counts_by_day.get(d, [0, 0, 0])
            if t_cnt > 0:
                active_days_in_period += 1
            period_runs += t_cnt
            label = d.strftime("%a") if num_days == 7 else d.strftime("%d %b")
            buckets.append(
                CodingBucketOut(
                    key=d.isoformat(),
                    label=label,
                    count=t_cnt,
                    python_count=py_cnt,
                    java_count=j_cnt,
                )
            )
        date_range_label = f"{start_d.strftime('%d %b %Y')} - {today_local.strftime('%d %b %Y')}"
    elif period == "1y":
        # Last 12 calendar months including current month
        cur_y, cur_m = today_local.year, today_local.month
        month_pairs: list[tuple[int, int]] = []
        for offset in range(11, -1, -1):
            total_m = (cur_y * 12 + (cur_m - 1)) - offset
            y, m = divmod(total_m, 12)
            month_pairs.append((y, m + 1))
        start_year_d = date(month_pairs[0][0], month_pairs[0][1], 1)
        for y, m in month_pairs:
            mk = f"{y:04d}-{m:02d}"
            t_cnt, py_cnt, j_cnt = counts_by_month.get(mk, [0, 0, 0])
            period_runs += t_cnt
            buckets.append(
                CodingBucketOut(
                    key=mk,
                    label=date(y, m, 1).strftime("%b %y"),
                    count=t_cnt,
                    python_count=py_cnt,
                    java_count=j_cnt,
                )
            )
        active_days_in_period = sum(1 for d in active_dates_sorted if d >= start_year_d)
        date_range_label = f"{start_year_d.strftime('%b %Y')} - {today_local.strftime('%b %Y')}"
    else:
        # All time: monthly series starting from account creation (or earliest run)
        acct_date = _to_local(user.created_at, tz_obj).date()
        start_ref = min(acct_date, earliest_day) if earliest_day else acct_date
        start_total_m = start_ref.year * 12 + (start_ref.month - 1)
        end_total_m = today_local.year * 12 + (today_local.month - 1)
        for total_m in range(start_total_m, end_total_m + 1):
            y, m = divmod(total_m, 12)
            mk = f"{y:04d}-{m + 1:02d}"
            t_cnt, py_cnt, j_cnt = counts_by_month.get(mk, [0, 0, 0])
            period_runs += t_cnt
            buckets.append(
                CodingBucketOut(
                    key=mk,
                    label=date(y, m + 1, 1).strftime("%b %y"),
                    count=t_cnt,
                    python_count=py_cnt,
                    java_count=j_cnt,
                )
            )
        active_days_in_period = total_active_days
        date_range_label = f"Since {start_ref.strftime('%d %b %Y')}"

    return CodingActivitySummaryOut(
        timezone=effective_tz,
        period=period,
        date_range_label=date_range_label,
        total_runs=period_runs,
        active_days_in_period=active_days_in_period,
        all_time_runs=all_time_runs,
        total_active_days=total_active_days,
        current_streak=current_streak,
        longest_streak=longest_streak,
        buckets=buckets,
        heatmap_days=heatmap_days,
    )


@router.get("/dashboard", response_model=DashboardResponse)
def get_dashboard(
    period: Literal["today", "7d", "30d", "1y", "all"] = Query(default="7d"),
    tz: str = Query(default="Asia/Kolkata", max_length=64),
    last_project_id: Optional[str] = Query(default=None, max_length=64),
    activity_page: int = Query(default=1, ge=1),
    activity_limit: int = Query(default=30, ge=5, le=100),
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
    proj_by_id = {p.id: p for p in projects}
    project_ids = [p.id for p in projects]

    all_nodes: list[FileNode] = []
    if project_ids:
        all_nodes = (
            db.query(FileNode)
            .filter(FileNode.project_id.in_(project_ids))
            .order_by(FileNode.updated_at.desc())
            .all()
        )

    counts_by_project: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    saved_files: list[SavedFileSummaryOut] = []
    saved_folders: list[SavedFolderSummaryOut] = []

    for n in all_nodes:
        parent_proj = proj_by_id.get(n.project_id)
        if not parent_proj:
            continue
        if n.is_folder:
            counts_by_project[n.project_id][1] += 1
            saved_folders.append(
                SavedFolderSummaryOut(
                    id=n.id,
                    name=n.name,
                    path=n.path,
                    project_id=parent_proj.id,
                    project_name=parent_proj.name,
                    project_language=parent_proj.language,
                    updated_at=n.updated_at,
                )
            )
        else:
            counts_by_project[n.project_id][0] += 1
            posix = PurePosixPath(n.path)
            parent_dir = str(posix.parent)
            folder_path = "" if parent_dir == "." else parent_dir
            suffix = posix.suffix.lower().lstrip(".")
            file_type = suffix.upper() if suffix else "TEXT"
            size_b = (
                n.content_size_bytes
                if n.content_size_bytes is not None
                else len((n.content or "").encode("utf-8"))
            )
            saved_files.append(
                SavedFileSummaryOut(
                    id=n.id,
                    name=n.name,
                    path=n.path,
                    folder_path=folder_path,
                    file_type=file_type,
                    project_id=parent_proj.id,
                    project_name=parent_proj.name,
                    project_language=parent_proj.language,
                    size_bytes=int(size_b),
                    updated_at=n.updated_at,
                )
            )

    saved_folders.sort(key=lambda d: (d.project_name.lower(), _natural_path_key(d.path)))
    saved_files.sort(
        key=lambda f: (
            f.project_name.lower(),
            _natural_path_key(f.folder_path),
            _natural_tokens(f.name),
        )
    )

    summaries: list[ProjectSummaryOut] = []
    total_files = 0
    total_folders = 0
    java_projects = 0
    python_projects = 0

    for p in projects:
        f_cnt, d_cnt = counts_by_project.get(p.id, [0, 0])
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

    total_activity_count = db.query(func.count(ActivityLog.id)).filter(ActivityLog.user_id == user.id).scalar() or 0
    offset = (activity_page - 1) * activity_limit
    recent_activity = (
        db.query(ActivityLog)
        .filter(ActivityLog.user_id == user.id)
        .order_by(ActivityLog.created_at.desc())
        .offset(offset)
        .limit(activity_limit)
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
    last_opened_proj = proj_by_id.get(last_project_id) if last_project_id else None
    last_opened_project = last_opened_proj.name if last_opened_proj else last_saved_project
    last_active_at = (
        recent_activity[0].created_at
        if recent_activity
        else (projects[0].updated_at if projects else user.created_at)
    )

    coding_activity = _build_coding_activity(db, user, period, tz)

    return DashboardResponse(
        user=UserOut.model_validate(user),
        stats=ProfileStatsOut(
            total_projects=len(projects),
            java_projects=java_projects,
            python_projects=python_projects,
            total_files=total_files,
            total_folders=total_folders,
            last_saved_project=last_saved_project,
            last_opened_project=last_opened_project,
            last_active_at=last_active_at,
        ),
        projects=summaries,
        total_projects_count=len(summaries),
        saved_files=saved_files,
        saved_folders=saved_folders,
        recent_activity=[ActivityLogOut.model_validate(a) for a in recent_activity],
        total_activity_count=int(total_activity_count),
        coding_activity=coding_activity,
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
