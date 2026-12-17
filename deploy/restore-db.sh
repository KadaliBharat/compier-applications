#!/usr/bin/env bash
set -euo pipefail

# Restore SQLite backup cleanly
if [ $# -lt 1 ]; then
  echo "Usage: sudo bash deploy/restore-db.sh /var/backups/codz/codz_YYYYMMDD_HHMMSS.db.gz"
  exit 1
fi

BACKUP_GZ="$1"
DB_PATH="/opt/codz-compiler/backend/data/codz.db"

systemctl stop codz-backend
if [ -f "${DB_PATH}" ]; then
  cp "${DB_PATH}" "${DB_PATH}.pre_restore_$(date -u +%Y%m%d_%H%M%S).bak"
fi
rm -f "${DB_PATH}-wal" "${DB_PATH}-shm"
gunzip -c "${BACKUP_GZ}" > "${DB_PATH}"
chown www-data:www-data "${DB_PATH}"
chmod 600 "${DB_PATH}"
systemctl start codz-backend
echo "Restored database from ${BACKUP_GZ} and restarted codz-backend."
