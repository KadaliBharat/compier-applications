from pathlib import Path
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import declarative_base, sessionmaker

from .config import get_settings

settings = get_settings()

# Ensure SQLite data directory exists when using a relative sqlite path
if settings.database_url.startswith("sqlite:///"):
    db_path = settings.database_url.replace("sqlite:///", "", 1)
    if db_path and db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)

connect_args = {"check_same_thread": False, "timeout": 30} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, future=True)


@event.listens_for(engine, "connect")
def _configure_sqlite(dbapi_connection, _connection_record):
    if settings.database_url.startswith("sqlite"):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA busy_timeout=5000;")
        cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def run_safe_migrations(target_engine: Engine) -> None:
    """Safely add new columns to existing SQLite tables without destroying data."""
    if not str(target_engine.url).startswith("sqlite"):
        return

    expected_columns = {
        "users": {
            "email_verified": "BOOLEAN NOT NULL DEFAULT 0",
            "role": "VARCHAR(16) NOT NULL DEFAULT 'user'",
            "is_active": "BOOLEAN NOT NULL DEFAULT 1",
            "must_change_password": "BOOLEAN NOT NULL DEFAULT 0",
            "password_changed_at": "DATETIME",
            "updated_at": "DATETIME",
        },
        "projects": {
            "folder_id": "VARCHAR(36)",
            "deleted_at": "DATETIME",
        },
        "file_nodes": {
            "object_key": "VARCHAR(512)",
            "content_sha256": "VARCHAR(64)",
            "content_size_bytes": "INTEGER",
        },
        "activity_logs": {
            "status": "VARCHAR(16) NOT NULL DEFAULT 'success'",
        },
        "execution_logs": {
            "project_id": "VARCHAR(36)",
            "outcome": "VARCHAR(24) NOT NULL DEFAULT 'completed'",
        },
        "notes": {
            "format": "VARCHAR(24) NOT NULL DEFAULT 'docx'",
            "mime_type": "VARCHAR(120) NOT NULL DEFAULT 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'",
            "backup_object_key": "VARCHAR(512)",
        },
    }

    with target_engine.begin() as conn:
        for table, columns in expected_columns.items():
            table_exists = conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name=:t"),
                {"t": table},
            ).fetchone()
            if not table_exists:
                continue
            existing = {
                row[1]
                for row in conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
            }
            for col_name, col_def in columns.items():
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"))
                    if col_name == "updated_at":
                        conn.execute(text(f"UPDATE {table} SET updated_at = created_at WHERE updated_at IS NULL"))
        users_exists = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='users'")
        ).fetchone()
        if users_exists:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_role ON users (role)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_is_active ON users (is_active)"))
        fn_exists = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='file_nodes'")
        ).fetchone()
        if fn_exists:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_file_nodes_object_key ON file_nodes (object_key)"))
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS auth_events ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36), "
                "email VARCHAR(255), "
                "event_type VARCHAR(32) NOT NULL, "
                "success BOOLEAN NOT NULL DEFAULT 1, "
                "ip_address VARCHAR(64) NOT NULL DEFAULT 'unknown', "
                "user_agent VARCHAR(255) NOT NULL DEFAULT 'Unknown', "
                "failure_reason VARCHAR(120), "
                "created_at DATETIME NOT NULL)"
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_auth_events_user_id ON auth_events (user_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_auth_events_email ON auth_events (email)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_auth_events_event_type ON auth_events (event_type)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_auth_events_created_at ON auth_events (created_at)"))
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS admin_audit_logs ("
                "id VARCHAR(36) PRIMARY KEY, "
                "admin_user_id VARCHAR(36), "
                "admin_username VARCHAR(80), "
                "action VARCHAR(64) NOT NULL, "
                "target_user_id VARCHAR(36), "
                "target_username VARCHAR(80), "
                "target_project_id VARCHAR(36), "
                "target_file_path VARCHAR(512), "
                "details VARCHAR(512) NOT NULL DEFAULT '', "
                "ip_address VARCHAR(64) NOT NULL DEFAULT 'unknown', "
                "result VARCHAR(16) NOT NULL DEFAULT 'success', "
                "created_at DATETIME NOT NULL)"
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_admin_user_id ON admin_audit_logs (admin_user_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_action ON admin_audit_logs (action)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_target_user_id ON admin_audit_logs (target_user_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_created_at ON admin_audit_logs (created_at)"))
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS notes ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE, "
                "project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE, "
                "title VARCHAR(200) NOT NULL DEFAULT 'Untitled Note', "
                "format VARCHAR(24) NOT NULL DEFAULT 'docx', "
                "mime_type VARCHAR(120) NOT NULL DEFAULT 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', "
                "object_key VARCHAR(512), "
                "backup_object_key VARCHAR(512), "
                "content_sha256 VARCHAR(64), "
                "content_size_bytes INTEGER, "
                "created_at DATETIME NOT NULL, "
                "updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "UPDATE notes SET format = 'blocknote', mime_type = 'application/json; charset=utf-8' "
                "WHERE object_key LIKE '%.json' AND (format IS NULL OR format = 'docx')"
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_user_id ON notes (user_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_project_id ON notes (project_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_object_key ON notes (object_key)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_updated_at ON notes (updated_at)"))
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS project_folders ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE, "
                "name VARCHAR(120) NOT NULL, "
                "parent_id VARCHAR(36) REFERENCES project_folders(id) ON DELETE SET NULL, "
                "created_at DATETIME NOT NULL, "
                "updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_project_folders_user_id ON project_folders (user_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_project_folders_parent_id ON project_folders (parent_id)"))
        projects_exists = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='projects'")
        ).fetchone()
        if projects_exists:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_projects_folder_id ON projects (folder_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_projects_deleted_at ON projects (deleted_at)"))
