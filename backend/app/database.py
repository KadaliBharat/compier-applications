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
            "updated_at": "DATETIME",
        },
        "file_nodes": {
            "object_key": "VARCHAR(512)",
            "content_sha256": "VARCHAR(64)",
            "content_size_bytes": "INTEGER",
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
