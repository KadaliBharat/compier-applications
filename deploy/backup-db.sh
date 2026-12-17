#!/usr/bin/env bash
set -euo pipefail

# Online-safe SQLite backup (safe while uvicorn is running with WAL mode)
DB_PATH="${1:-/opt/codz-compiler/backend/data/codz.db}"
BACKUP_DIR="${2:-/var/backups/codz}"
mkdir -p "${BACKUP_DIR}"
STAMP=$(date -u +%Y%m%d_%H%M%S)
OUT_FILE="${BACKUP_DIR}/codz_${STAMP}.db"

sqlite3 "${DB_PATH}" ".backup '${OUT_FILE}'"
gzip -f "${OUT_FILE}"
echo "Backup created: ${OUT_FILE}.gz"
