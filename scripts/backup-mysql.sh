#!/usr/bin/env bash
set -euo pipefail
umask 077

# Skrip Backup Harian MySQL BEMAS (SRS NFR-07 — Retensi 14 Hari)
# Dapat dijalankan langsung dari cron host VPS:
# 0 2 * * * /path/to/ippl/scripts/backup-mysql.sh >> /var/log/bemas-backup.log 2>&1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ROOT_ENV_FILE="${REPO_ROOT}/.env"

if [ -f "${ROOT_ENV_FILE}" ]; then
  while IFS= read -r raw_line || [ -n "${raw_line}" ]; do
    line="${raw_line%$'\r'}"
    line="${line#$'\xEF\xBB\xBF'}"
    case "${line}" in
      ''|\#*) continue ;;
    esac
    if [[ "${line}" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      val="${BASH_REMATCH[2]}"
      val="${val#\"}"
      val="${val%\"}"
      val="${val#\'}"
      val="${val%\'}"
      if [ -z "${!key+x}" ]; then
        export "${key}=${val}"
      fi
    fi
  done < "${ROOT_ENV_FILE}"
fi

BACKUP_DIR="${BACKUP_DIR:-${REPO_ROOT}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${MYSQL_CONTAINER_NAME:-bemas-mysql-db}"
DB_NAME="${DB_NAME:-bemas_db}"
DB_USER="${DB_USER:-bemas_user}"
DB_PASSWORD="${DB_PASSWORD:-bemas_password}"

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/bemas_${DB_NAME}_${TIMESTAMP}.sql.gz"

echo "[bemas-backup] Memulai backup database '${DB_NAME}' -> ${BACKUP_FILE}"

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
  docker exec -e MYSQL_PWD="${DB_PASSWORD}" "${CONTAINER_NAME}" \
    mysqldump -u "${DB_USER}" --single-transaction --quick --routines --triggers "${DB_NAME}" \
    | gzip -c > "${BACKUP_FILE}"
else
  DB_HOST="${DB_HOST:-127.0.0.1}"
  DB_PORT="${DB_PORT:-3307}"
  MYSQL_PWD="${DB_PASSWORD}" mysqldump -h "${DB_HOST}" -P "${DB_PORT}" -u "${DB_USER}" \
    --single-transaction --quick --routines --triggers "${DB_NAME}" \
    | gzip -c > "${BACKUP_FILE}"
fi

if [ ! -s "${BACKUP_FILE}" ]; then
  echo "[bemas-backup] ERROR: File backup kosong, menghapus artefak rusak." >&2
  rm -f "${BACKUP_FILE}"
  exit 1
fi

# Hapus arsip lebih lama dari RETENTION_DAYS
find "${BACKUP_DIR}" -type f -name "bemas_${DB_NAME}_*.sql.gz" -mtime +"${RETENTION_DAYS}" -delete

echo "[bemas-backup] Backup selesai: $(du -h "${BACKUP_FILE}" | cut -f1)"
