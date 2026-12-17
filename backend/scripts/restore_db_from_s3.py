"""Safely restore a SQLite database backup from S3 / object storage backups/ prefix.

Usage (from backend/ directory):
    python -m scripts.restore_db_from_s3 --list
    python -m scripts.restore_db_from_s3 --key backups/codz_20261217_120000.db.gz --apply
"""

from __future__ import annotations

import argparse
import gzip
import os
import sqlite3
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import get_settings  # noqa: E402
from app.storage import StorageBackend, get_storage_backend  # noqa: E402


def restore_backup_from_storage(
    storage: StorageBackend,
    backup_key: str,
    target_db_path: Path,
) -> Path:
    """Download, verify SQLite integrity, back up existing DB, and replace safely."""
    clean_key = (backup_key or "").lstrip("/")
    if not clean_key.startswith("backups/"):
        raise ValueError("Backup key must be inside the backups/ prefix.")

    compressed = storage.get_bytes(clean_key)
    db_bytes = gzip.decompress(compressed) if clean_key.endswith(".gz") else compressed

    target_db_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path_str = tempfile.mkstemp(prefix=".codz_restore_", dir=str(target_db_path.parent))
    tmp_path = Path(tmp_path_str)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(db_bytes)
            f.flush()
            os.fsync(f.fileno())

        # Verify SQLite structural integrity before swapping production DB
        check_conn = sqlite3.connect(str(tmp_path))
        try:
            row = check_conn.execute("PRAGMA integrity_check;").fetchone()
            if not row or row[0] != "ok":
                raise RuntimeError(f"Backup failed SQLite PRAGMA integrity_check: {row}")
        finally:
            check_conn.close()

        pre_restore_backup = None
        if target_db_path.exists():
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
            pre_restore_backup = target_db_path.parent / f"{target_db_path.name}.pre_restore_{stamp}.bak"
            src = sqlite3.connect(str(target_db_path))
            try:
                dst = sqlite3.connect(str(pre_restore_backup))
                try:
                    src.backup(dst)
                finally:
                    dst.close()
            finally:
                src.close()

        for suffix in ("-wal", "-shm"):
            sidecar = Path(str(target_db_path) + suffix)
            sidecar.unlink(missing_ok=True)

        os.replace(tmp_path, target_db_path)
        return pre_restore_backup or target_db_path
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _resolve_sqlite_path(database_url: str) -> Path:
    if database_url.startswith("sqlite:///"):
        raw = database_url.replace("sqlite:///", "", 1)
        if raw and raw != ":memory:":
            return Path(raw).resolve()
    raise RuntimeError(f"Unsupported DATABASE_URL for SQLite restore: {database_url}")


def main() -> int:
    parser = argparse.ArgumentParser(description="List or restore SQLite backups stored under S3 backups/ prefix.")
    parser.add_argument("--list", action="store_true", help="List available backups in object storage.")
    parser.add_argument("--key", type=str, default=None, help="Object key to restore (e.g. backups/codz_...db.gz).")
    parser.add_argument("--latest", action="store_true", help="Select the most recent backup under backups/.")
    parser.add_argument("--apply", action="store_true", help="Required flag to actually overwrite the target SQLite file.")
    parser.add_argument("--db-path", type=Path, default=None, help="Target SQLite path (defaults to DATABASE_URL).")
    args = parser.parse_args()

    settings = get_settings()
    settings.validate_production_security()
    storage = get_storage_backend()

    if args.list:
        keys = storage.list_prefix("backups/")
        print(f"Available backups in {storage.provider_name} (backups/):")
        for k in keys:
            print(f"  - {k}")
        if not keys:
            print("  (none)")
        return 0

    selected_key = args.key
    if args.latest:
        keys = sorted(storage.list_prefix("backups/"))
        if not keys:
            print("No backups found under backups/.", file=sys.stderr)
            return 1
        selected_key = keys[-1]

    if not selected_key:
        parser.error("Specify --list, --key <backups/...>, or --latest")

    db_path = args.db_path.resolve() if args.db_path else _resolve_sqlite_path(settings.database_url)
    if not args.apply:
        print(f"DRY RUN: would restore '{selected_key}' -> '{db_path}'. Re-run with --apply after stopping codz-backend.")
        return 0

    safety_path = restore_backup_from_storage(storage, selected_key, db_path)
    print(f"Restored '{selected_key}' -> '{db_path}'.")
    if safety_path != db_path:
        print(f"Pre-restore safety copy saved at: {safety_path}")
    print("Ensure permissions (chown www-data:www-data, chmod 600) and restart codz-backend.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
