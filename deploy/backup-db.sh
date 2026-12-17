#!/usr/bin/env bash
set -euo pipefail

# Online-safe SQLite backup (safe while uvicorn is running with WAL mode)
# Uses S3 backup helper automatically when backend/.venv and S3 config are present.
APP_BACKEND="/opt/codz-compiler/backend"
DB_PATH="${1:-${APP_BACKEND}/data/codz.db}"
BACKUP_DIR="${2:-/var/backups/codz}"
mkdir -p "${BACKUP_DIR}"

if [ -x "${APP_BACKEND}/.venv/bin/python" ] && [ -f "${APP_BACKEND}/scripts/backup_db_to_s3.py" ]; then
  cd "${APP_BACKEND}"
  .venv/bin/python -m scripts.backup_db_to_s3 --db-path "${DB_PATH}" --backup-dir "${BACKUP_DIR}"
else
  STAMP=$(date -u +%Y%m%d_%H%M%S)
  OUT_FILE="${BACKUP_DIR}/codz_${STAMP}.db"
  sqlite3 "${DB_PATH}" ".backup '${OUT_FILE}'"
  gzip -f "${OUT_FILE}"
  echo "Backup created: ${OUT_FILE}.gz"
fi
