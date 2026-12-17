from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, EmailStr, Field


# --- Auth Schemas ---

class EmailRegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)
    profession: Optional[str] = Field(default="Student / Developer", max_length=120)


class EmailLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class QuickRegisterRequest(BaseModel):
    """Create a persistent account WITHOUT email or password (username-based)."""
    name: str = Field(..., min_length=1, max_length=120)
    username: Optional[str] = Field(default=None, min_length=2, max_length=60)
    profession: Optional[str] = Field(default="Learner", max_length=120)


class QuickLoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=80)


class UpgradeAccountRequest(BaseModel):
    """Allow a quick-account user to attach an email and password later."""
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)


class UserOut(BaseModel):
    id: str
    name: str
    username: str
    email: Optional[str] = None
    profession: Optional[str] = None
    auth_provider: str
    avatar_url: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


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
    nodes: list[BulkNodeItem]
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
    nodes: list[ImportNodeItem] = []


# --- Execution Schemas ---

class RunFileItem(BaseModel):
    path: str = Field(..., min_length=1, max_length=512)
    content: str = ""


class SyncRunRequest(BaseModel):
    language: Literal["java", "python"]
    entry_file: str
    files: list[RunFileItem]
    stdin: str = ""
