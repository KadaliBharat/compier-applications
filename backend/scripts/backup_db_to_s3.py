"""Online-safe SQLite database backup to local disk + S3 backups/ prefix.

Usage (from backend/ directory):
    python -m scripts.backup_db_to_s3
    python -m scripts.backup_db_to_s3 --backup-dir /var/backups/codz
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import get_settings  # noqa: E402
from app.storage import StorageBackend, build_backup_key, get_storage_backend  # noqa: E402


def create_and_upload_backup(
    db_path: Path,
    local_backup_dir: Path,
    storage: StorageBackend,
) -> dict[str, str | int]:
    """Perform SQLite online backup, gzip locally, and upload to backups/ in object storage."""
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite database does not exist: {db_path}")

    local_backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    raw_backup = local_backup_dir / f"codz_{stamp}.db"
    gz_backup = local_backup_dir / f"codz_{stamp}.db.gz"

    src = sqlite3.connect(str(db_path))
    try:
        dst = sqlite3.connect(str(raw_backup))
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()

    with open(raw_backup, "rb") as f_in, gzip.open(gz_backup, "wb", compresslevel=6) as f_out:
        shutil.copyfileobj(f_in, f_out)
    raw_backup.unlink(missing_ok=True)

    payload = gz_backup.read_bytes()
    sha256_hex = hashlib.sha256(payload).hexdigest()
    object_key = build_backup_key(gz_backup.name)
    meta = storage.put_bytes(object_key, payload, content_type="application/gzip")

    return {
        "local_path": str(gz_backup),
        "object_key": meta.key,
        "size_bytes": len(payload),
        "sha256": sha256_hex,
        "provider": storage.provider_name,
    }


def _resolve_sqlite_path(database_url: str) -> Path:
    if database_url.startswith("sqlite:///"):
        raw = database_url.replace("sqlite:///", "", 1)
        if raw and raw != ":memory:":
            return Path(raw).resolve()
    raise RuntimeError(f"Unsupported DATABASE_URL for SQLite backup: {database_url}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Online SQLite backup to local directory + S3 backups/ prefix.")
    parser.add_argument("--db-path", type=Path, default=None, help="Path to SQLite .db file (defaults to DATABASE_URL).")
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=BACKEND_ROOT / "data" / "backups",
        help="Directory to keep local compressed backups.",
    )
    args = parser.parse_args()

    settings = get_settings()
    settings.validate_production_security()
    db_path = args.db_path.resolve() if args.db_path else _resolve_sqlite_path(settings.database_url)
    storage = get_storage_backend()

    result = create_and_upload_backup(db_path, args.backup_dir.resolve(), storage)
    print("SQLite backup completed successfully:")
    print(f"  Local copy : {result['local_path']}")
    print(f"  Storage key: {result['object_key']} ({result['provider']})")
    print(f"  Size bytes : {result['size_bytes']}")
    print(f"  SHA-256    : {result['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
