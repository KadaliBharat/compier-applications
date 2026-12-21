from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, EmailStr, Field


# --- Auth Schemas ---

class EmailRegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    profession: Optional[str] = Field(default="Student / Developer", max_length=120)


class EmailLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=256)
    new_password: str = Field(..., min_length=8, max_length=128)


class VerifyEmailRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=256)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class UserOut(BaseModel):
    id: str
    name: str
    username: str
    email: Optional[str] = None
    email_verified: bool
    role: Literal["user", "admin"] = "user"
    is_active: bool = True
    must_change_password: bool = False
    password_changed_at: Optional[datetime] = None
    profession: Optional[str] = None
    auth_provider: str
    avatar_url: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    user: UserOut
    csrf_token: str


# --- Profile & Dashboard Schemas ---

class ProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    username: Optional[str] = Field(default=None, min_length=2, max_length=60)
    profession: Optional[str] = Field(default=None, max_length=120)
    avatar_url: Optional[str] = Field(default=None, max_length=262144)


class DeleteAccountRequest(BaseModel):
    confirmation: str = Field(..., min_length=1, max_length=32)
    password: Optional[str] = Field(default=None, max_length=128)


class ProfileStatsOut(BaseModel):
    total_projects: int
    java_projects: int
    python_projects: int
    total_files: int
    total_folders: int
    last_saved_project: Optional[str] = None
    last_opened_project: Optional[str] = None
    last_active_at: Optional[datetime] = None


class ProjectSummaryOut(BaseModel):
    id: str
    name: str
    language: Literal["java", "python"]
    entry_file: str
    file_count: int
    folder_count: int
    created_at: datetime
    updated_at: datetime


class SavedFileSummaryOut(BaseModel):
    id: str
    name: str
    path: str
    folder_path: str
    file_type: str
    project_id: str
    project_name: str
    project_language: Literal["java", "python"]
    size_bytes: int
    updated_at: datetime


class SavedFolderSummaryOut(BaseModel):
    id: str
    name: str
    path: str
    project_id: str
    project_name: str
    project_language: Literal["java", "python"]
    updated_at: datetime


class ActivityLogOut(BaseModel):
    id: str
    action: str
    project_id: Optional[str] = None
    details: str
    status: str = "success"
    created_at: datetime

    model_config = {"from_attributes": True}


class CodingBucketOut(BaseModel):
    key: str
    label: str
    count: int
    python_count: int = 0
    java_count: int = 0


class HeatmapDayOut(BaseModel):
    date: str
    count: int


class CodingActivitySummaryOut(BaseModel):
    timezone: str
    period: Literal["today", "7d", "30d", "1y", "all"]
    date_range_label: str
    total_runs: int
    active_days_in_period: int
    all_time_runs: int
    total_active_days: int
    current_streak: int
    longest_streak: int
    buckets: list[CodingBucketOut]
    heatmap_days: list[HeatmapDayOut]


class SessionOut(BaseModel):
    id: str
    user_agent: str
    ip_address: str
    created_at: datetime
    last_seen_at: datetime
    expires_at: datetime
    is_current: bool = False


class DashboardResponse(BaseModel):
    user: UserOut
    stats: ProfileStatsOut
    projects: list[ProjectSummaryOut]
    total_projects_count: int = 0
    saved_files: list[SavedFileSummaryOut] = []
    saved_folders: list[SavedFolderSummaryOut] = []
    recent_activity: list[ActivityLogOut]
    total_activity_count: int = 0
    coding_activity: CodingActivitySummaryOut
    active_sessions: list[SessionOut]


# --- Project & File Tree Schemas ---

class FileNodeOut(BaseModel):
    id: str
    project_id: str
    path: str
    name: str
    is_folder: bool
    is_binary: bool = False
    mime_type: Optional[str] = None
    content: str
    updated_at: datetime

    model_config = {"from_attributes": True}


class ProjectFolderCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    parent_id: Optional[str] = None


class ProjectFolderUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    parent_id: Optional[str] = None


class ProjectFolderOut(BaseModel):
    id: str
    user_id: str
    name: str
    parent_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ProjectOut(BaseModel):
    id: str
    name: str
    language: Literal["java", "python"]
    entry_file: str
    notes: str
    folder_id: Optional[str] = None
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ProjectWithFilesOut(ProjectOut):
    nodes: list[FileNodeOut] = []


class CreateProjectRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    language: Literal["java", "python"] = "python"
    folder_id: Optional[str] = None


class UpdateProjectRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    language: Optional[Literal["java", "python"]] = None
    entry_file: Optional[str] = Field(default=None, min_length=1, max_length=512)
    notes: Optional[str] = None
    folder_id: Optional[str] = None


class CreateNodeRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    is_folder: bool = False
    content: str = ""


class BulkNodeItem(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    is_folder: bool = False
    content: str = ""


class BulkCreateNodesRequest(BaseModel):
    nodes: list[BulkNodeItem] = Field(..., max_length=500)
    overwrite: bool = True


class UpdateNodeRequest(BaseModel):
    new_path: Optional[str] = Field(default=None, min_length=1, max_length=512)
    content: Optional[str] = None
    overwrite: bool = False


class ImportNodeItem(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    is_folder: bool = False
    content: str = ""


class ImportWorkspaceRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    language: Literal["java", "python"] = "python"
    entry_file: str = "main.py"
    notes: str = ""
    nodes: list[ImportNodeItem] = Field(..., max_length=500)


# --- Execution Schemas ---

class RunFileItem(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    content: str = ""


class SyncRunRequest(BaseModel):
    language: Literal["java", "python"]
    entry_file: str
    files: list[RunFileItem] = Field(..., max_length=200)
    stdin: str = ""


# --- Admin RBAC Schemas ---

class AdminPlatformStatsOut(BaseModel):
    total_users: int
    active_users: int
    disabled_users: int
    admin_users: int
    total_projects: int
    java_projects: int
    python_projects: int
    total_files: int = 0
    total_executions: int
    python_executions: int
    java_executions: int
    failed_executions: int
    infra_failures: int = 0
    executions_last_24h: int


class AdminUserOut(BaseModel):
    id: str
    name: str
    username: str
    email: Optional[str] = None
    role: Literal["user", "admin"]
    is_active: bool
    email_verified: bool
    auth_provider: str
    project_count: int = 0
    java_projects: int = 0
    python_projects: int = 0
    file_count: int = 0
    execution_count: int = 0
    must_change_password: bool = False
    password_changed_at: Optional[datetime] = None
    password_reset_pending: bool = False
    active_session_count: int = 0
    last_login_at: Optional[datetime] = None
    last_activity_at: Optional[datetime] = None
    created_at: datetime
    updated_at: Optional[datetime] = None


class AdminExecutionOut(BaseModel):
    id: str
    actor_type: str
    username: Optional[str] = None
    language: str
    mode: str
    exit_code: int
    outcome: str = "completed"
    duration_ms: int
    created_at: datetime


class AdminAuthEventOut(BaseModel):
    id: str
    user_id: Optional[str] = None
    username: Optional[str] = None
    email: Optional[str] = None
    event_type: str
    success: bool
    ip_address: str
    user_agent: str
    failure_reason: Optional[str] = None
    created_at: datetime


class AdminProjectOverviewOut(BaseModel):
    id: str
    name: str
    language: Literal["java", "python"]
    owner_id: str
    owner_name: str
    owner_username: str
    file_count: int
    folder_count: int
    created_at: datetime
    updated_at: datetime


class AdminDailyExecBucketOut(BaseModel):
    date: str
    label: str
    python_count: int
    java_count: int


class AdminProjectNodeOut(BaseModel):
    id: str
    project_id: str
    name: str
    path: str
    is_folder: bool
    size_bytes: int = 0
    updated_at: datetime


class AdminFileContentOut(BaseModel):
    id: str
    project_id: str
    project_name: str
    language: Literal["java", "python"]
    name: str
    path: str
    size_bytes: int
    updated_at: datetime
    content: str


class AdminAuditLogOut(BaseModel):
    id: str
    admin_user_id: Optional[str] = None
    admin_username: Optional[str] = None
    action: str
    target_user_id: Optional[str] = None
    target_username: Optional[str] = None
    target_project_id: Optional[str] = None
    target_file_path: Optional[str] = None
    details: str
    ip_address: str
    result: str = "success"
    created_at: datetime


class AdminDashboardResponse(BaseModel):
    stats: AdminPlatformStatsOut
    recent_registrations: list[AdminUserOut]
    users: list[AdminUserOut]
    total_users_matching: int = 0
    recent_executions: list[AdminExecutionOut]
    recent_auth_events: list[AdminAuthEventOut] = []
    projects_overview: list[AdminProjectOverviewOut] = []
    execution_series: list[AdminDailyExecBucketOut] = []
    audit_logs: list[AdminAuditLogOut] = []


class AdminUserDetailResponse(BaseModel):
    user: AdminUserOut
    projects: list[ProjectSummaryOut]
    login_history: list[AdminAuthEventOut]
    has_login_history: bool
    recent_activity: list[ActivityLogOut]
    recent_executions: list[AdminExecutionOut]
    active_sessions: list[SessionOut] = []
    audit_logs: list[AdminAuditLogOut] = []


class AdminUserUpdateRequest(BaseModel):
    is_active: Optional[bool] = None
    role: Optional[Literal["user", "admin"]] = None


class AdminForcePasswordRequest(BaseModel):
    required: bool = True


class AdminSecurityActionResponse(BaseModel):
    status: str
    message: str
    user: AdminUserOut


class CreateNoteRequest(BaseModel):
    title: str = Field(default="Untitled Note", min_length=1, max_length=200)
    format: Literal["docx", "blocknote"] = "docx"
    content: Optional[list[dict]] = None


class UpdateNoteRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    content: Optional[list[dict]] = None


class NoteSummaryOut(BaseModel):
    id: str
    user_id: str
    project_id: str
    title: str
    filename: str = ""
    format: Literal["docx", "blocknote"] = "docx"
    mime_type: Optional[str] = None
    has_backup: bool = False
    content_sha256: Optional[str] = None
    content_size_bytes: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class NoteDetailOut(NoteSummaryOut):
    content: list[dict] = Field(default_factory=list)
    migration_warnings: list[str] = Field(default_factory=list)
