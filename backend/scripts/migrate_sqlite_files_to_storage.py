"""Idempotent migration script: moves legacy SQLite FileNode.content into configured StorageBackend.

Usage (from backend/ directory):
    python -m scripts.migrate_sqlite_files_to_storage --dry-run
    python -m scripts.migrate_sqlite_files_to_storage --apply
"""

from __future__ import annotations

import argparse
import hashlib
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

# Ensure backend/ is on sys.path when invoked directly as python scripts/migrate_sqlite_files_to_storage.py
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import get_settings  # noqa: E402
from app.database import SessionLocal, engine, run_safe_migrations  # noqa: E402
from app.models import FileNode, Project  # noqa: E402
from app.storage import (  # noqa: E402
    StorageBackend,
    build_object_key,
    compute_sha256_and_size,
    get_storage_backend,
)


@dataclass
class MigrationReport:
    mode: str
    backup_path: Optional[str] = None
    discovered: int = 0
    migrated: int = 0
    skipped: int = 0
    failed: int = 0
    errors: list[str] = field(default_factory=list)


def backup_sqlite_online(db_path: Path, backup_dir: Optional[Path] = None) -> Path:
    """Create an online-safe timestamped SQLite backup before mutating records."""
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite database not found: {db_path}")
    target_dir = backup_dir or db_path.parent
    target_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    backup_path = target_dir / f"{db_path.name}.pre_s3_migration_{stamp}.bak"
    src = sqlite3.connect(str(db_path))
    try:
        dst = sqlite3.connect(str(backup_path))
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()
    return backup_path


def _guess_content_type(path: str) -> str:
    return "application/json; charset=utf-8" if (path or "").lower().endswith(".json") else "text/plain; charset=utf-8"


def migrate_sqlite_files_to_storage(
    db: Session,
    storage: StorageBackend,
    *,
    apply: bool = False,
    sqlite_db_path: Optional[Path] = None,
    backup_dir: Optional[Path] = None,
) -> MigrationReport:
    """Migrate non-folder FileNodes lacking an object_key into ``storage``.

    Safe to resume after interruption: commits per node only after uploading AND
    re-downloading + verifying SHA-256 checksum. Never deletes existing S3 data.
    """
    report = MigrationReport(mode="apply" if apply else "dry-run")

    if apply and sqlite_db_path is not None and sqlite_db_path.exists():
        bkp = backup_sqlite_online(sqlite_db_path, backup_dir=backup_dir)
        report.backup_path = str(bkp)

    rows = (
        db.query(FileNode, Project.user_id)
        .join(Project, FileNode.project_id == Project.id)
        .order_by(FileNode.created_at.asc())
        .all()
    )

    report.discovered = sum(1 for node, _ in rows if not node.is_folder)

    for node, user_id in rows:
        if node.is_folder:
            continue
        if node.object_key:
            report.skipped += 1
            continue

        raw_content = node.content or ""
        expected_sha256, expected_size = compute_sha256_and_size(raw_content)
        target_key = build_object_key(user_id, node.project_id, node.id)

        if not apply:
            report.migrated += 1
            continue

        try:
            storage.put_text(target_key, raw_content, content_type=_guess_content_type(node.path))
            downloaded_bytes = storage.get_bytes(target_key)
            actual_sha256 = hashlib.sha256(downloaded_bytes).hexdigest()
            if actual_sha256 != expected_sha256 or len(downloaded_bytes) != expected_size:
                raise RuntimeError(
                    f"Checksum/size verification failed for node={node.id} key={target_key} "
                    f"(expected {expected_sha256}/{expected_size}, got {actual_sha256}/{len(downloaded_bytes)})"
                )

            node.object_key = target_key
            node.content_sha256 = expected_sha256
            node.content_size_bytes = expected_size
            node.content = ""
            db.commit()
            report.migrated += 1
        except Exception as exc:
            db.rollback()
            report.failed += 1
            report.errors.append(f"node={node.id} path='{node.path}' project={node.project_id}: {exc}")

    return report


def _resolve_sqlite_path(database_url: str) -> Optional[Path]:
    if database_url.startswith("sqlite:///"):
        raw = database_url.replace("sqlite:///", "", 1)
        if raw and raw != ":memory:":
            return Path(raw).resolve()
    return None


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Migrate legacy SQLite FileNode.content into configured object storage (S3 or local)."
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect and report pending files without modifying storage or SQLite (default).",
    )
    mode_group.add_argument(
        "--apply",
        action="store_true",
        help="Back up SQLite, upload files, verify SHA-256 readback, and update SQLite metadata.",
    )
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=None,
        help="Optional directory for pre-migration SQLite backup.",
    )
    args = parser.parse_args()
    apply_changes = bool(args.apply)

    settings = get_settings()
    settings.validate_production_security()
    run_safe_migrations(engine)
    storage = get_storage_backend()
    db_path = _resolve_sqlite_path(settings.database_url)

    with SessionLocal() as db:
        report = migrate_sqlite_files_to_storage(
            db,
            storage,
            apply=apply_changes,
            sqlite_db_path=db_path,
            backup_dir=args.backup_dir,
        )

    print(f"=== Codz SQLite -> Object Storage Migration ({report.mode}) ===")
    print(f"Storage provider : {storage.provider_name}")
    if report.backup_path:
        print(f"SQLite backup    : {report.backup_path}")
    print(f"Discovered files : {report.discovered}")
    print(f"Migrated         : {report.migrated}")
    print(f"Skipped (existing): {report.skipped}")
    print(f"Failed           : {report.failed}")
    if report.errors:
        print("\nErrors (original SQLite content preserved for failed items):")
        for err in report.errors:
            print(f"  - {err}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
