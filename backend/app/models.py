import uuid
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=new_uuid)
    name = Column(String(120), nullable=False)
    username = Column(String(80), unique=True, index=True, nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=True)
    password_hash = Column(String(255), nullable=True)
    email_verified = Column(Boolean, nullable=False, default=False)
    role = Column(String(16), nullable=False, default="user", index=True)  # user | admin
    is_active = Column(Boolean, nullable=False, default=True, index=True)
    must_change_password = Column(Boolean, nullable=False, default=False)
    password_changed_at = Column(DateTime(timezone=True), nullable=True)
    profession = Column(String(120), nullable=True, default="Learner")
    auth_provider = Column(String(32), nullable=False, default="email")  # email | google
    google_sub = Column(String(255), unique=True, nullable=True)
    avatar_url = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=True)

    projects = relationship("Project", back_populates="owner", cascade="all, delete-orphan")
    activities = relationship("ActivityLog", back_populates="user", cascade="all, delete-orphan")
    sessions = relationship("UserSession", back_populates="user", cascade="all, delete-orphan")
    tokens = relationship("AuthToken", back_populates="user", cascade="all, delete-orphan")


class ProjectFolder(Base):
    __tablename__ = "project_folders"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    parent_id = Column(String(36), ForeignKey("project_folders.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class Project(Base):
    __tablename__ = "projects"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    folder_id = Column(String(36), ForeignKey("project_folders.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(120), nullable=False)
    language = Column(String(20), nullable=False, default="python")  # java | python
    entry_file = Column(String(512), nullable=False, default="main.py")
    notes = Column(Text, nullable=False, default="")
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    owner = relationship("User", back_populates="projects")
    nodes = relationship("FileNode", back_populates="project", cascade="all, delete-orphan")
    note_docs = relationship("Note", back_populates="project", cascade="all, delete-orphan")


class FileNode(Base):
    __tablename__ = "file_nodes"
    __table_args__ = (UniqueConstraint("project_id", "path", name="uq_project_node_path"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    project_id = Column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    path = Column(String(512), nullable=False)
    name = Column(String(255), nullable=False)
    is_folder = Column(Boolean, nullable=False, default=False)
    content = Column(Text, nullable=False, default="")
    object_key = Column(String(512), nullable=True, index=True)
    content_sha256 = Column(String(64), nullable=True)
    content_size_bytes = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="nodes")


class Note(Base):
    __tablename__ = "notes"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    project_id = Column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False, default="Untitled Note")
    format = Column(String(24), nullable=False, default="docx")  # docx | blocknote
    mime_type = Column(
        String(120),
        nullable=False,
        default="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    object_key = Column(String(512), nullable=True, index=True)
    backup_object_key = Column(String(512), nullable=True)
    content_sha256 = Column(String(64), nullable=True)
    content_size_bytes = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="note_docs")


class ActivityLog(Base):
    __tablename__ = "activity_logs"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    project_id = Column(String(36), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True)
    action = Column(String(64), nullable=False)
    details = Column(String(512), nullable=False, default="")
    status = Column(String(16), nullable=False, default="success")  # success | failed
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)

    user = relationship("User", back_populates="activities")


class AuthEvent(Base):
    __tablename__ = "auth_events"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    email = Column(String(255), nullable=True, index=True)
    event_type = Column(String(32), nullable=False, index=True)  # login | login_failed | logout | google_login | session_revoked
    success = Column(Boolean, nullable=False, default=True)
    ip_address = Column(String(64), nullable=False, default="unknown")
    user_agent = Column(String(255), nullable=False, default="Unknown")
    failure_reason = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class UserSession(Base):
    __tablename__ = "user_sessions"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    jti = Column(String(64), unique=True, nullable=False, index=True)
    user_agent = Column(String(255), nullable=False, default="Unknown")
    ip_address = Column(String(64), nullable=False, default="unknown")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    last_seen_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User", back_populates="sessions")


class AuthToken(Base):
    __tablename__ = "auth_tokens"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, nullable=False, index=True)
    purpose = Column(String(32), nullable=False)  # verify_email | reset_password
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    user = relationship("User", back_populates="tokens")


class ExecutionLog(Base):
    __tablename__ = "execution_logs"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    project_id = Column(String(36), nullable=True, index=True)
    actor_type = Column(String(16), nullable=False, default="guest")  # user | guest
    language = Column(String(16), nullable=False)  # python | java
    mode = Column(String(8), nullable=False, default="ws")  # rest | ws
    exit_code = Column(Integer, nullable=False, default=0)
    outcome = Column(String(24), nullable=False, default="completed")  # completed | compile_error | runtime_error | timeout | infra_error
    duration_ms = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class AdminAuditLog(Base):
    __tablename__ = "admin_audit_logs"

    id = Column(String(36), primary_key=True, default=new_uuid)
    admin_user_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    admin_username = Column(String(80), nullable=True)
    action = Column(String(64), nullable=False, index=True)
    target_user_id = Column(String(36), nullable=True, index=True)
    target_username = Column(String(80), nullable=True)
    target_project_id = Column(String(36), nullable=True)
    target_file_path = Column(String(512), nullable=True)
    details = Column(String(512), nullable=False, default="")
    ip_address = Column(String(64), nullable=False, default="unknown")
    result = Column(String(16), nullable=False, default="success")  # success | failed
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
