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


class ActivityLogOut(BaseModel):
    id: str
    action: str
    project_id: Optional[str] = None
    details: str
    created_at: datetime

    model_config = {"from_attributes": True}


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
    recent_activity: list[ActivityLogOut]
    active_sessions: list[SessionOut]


# --- Project & File Tree Schemas ---

class FileNodeOut(BaseModel):
    id: str
    project_id: str
    path: str
    name: str
    is_folder: bool
    content: str
    updated_at: datetime

    model_config = {"from_attributes": True}


class ProjectOut(BaseModel):
    id: str
    name: str
    language: Literal["java", "python"]
    entry_file: str
    notes: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ProjectWithFilesOut(ProjectOut):
    nodes: list[FileNodeOut] = []


class CreateProjectRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    language: Literal["java", "python"] = "python"


class UpdateProjectRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    language: Optional[Literal["java", "python"]] = None
    entry_file: Optional[str] = Field(default=None, min_length=1, max_length=512)
    notes: Optional[str] = None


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
    total_executions: int
    python_executions: int
    java_executions: int
    failed_executions: int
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
    execution_count: int = 0
    created_at: datetime
    updated_at: Optional[datetime] = None


class AdminExecutionOut(BaseModel):
    id: str
    actor_type: str
    username: Optional[str] = None
    language: str
    mode: str
    exit_code: int
    duration_ms: int
    created_at: datetime


class AdminDashboardResponse(BaseModel):
    stats: AdminPlatformStatsOut
    recent_registrations: list[AdminUserOut]
    users: list[AdminUserOut]
    recent_executions: list[AdminExecutionOut]


class AdminUserUpdateRequest(BaseModel):
    is_active: Optional[bool] = None
    role: Optional[Literal["user", "admin"]] = None
