#!/usr/bin/env bash
# Restores a backup made by backup-db.sh.
# Usage:  bash scripts/restore-db.sh backups/vyaparvoice-YYYYmmdd-HHMMSS.sql.gz [target-database]
# The default target is the live database. Restoring over live data replaces it: stop the app first.
set -euo pipefail

FILE="${1:?Give the backup file to restore}"
CONTAINER="${DB_CONTAINER:-vyaparvoice-db}"
DB="${2:-${DB_NAME:-vyaparvoice}}"
USER="${DB_USER:-vyapar}"

if [ ! -f "$FILE" ]; then
  echo "No such file: $FILE" >&2
  exit 1
fi
gunzip -c "$FILE" | docker exec -i "$CONTAINER" psql -U "$USER" -d "$DB" -v ON_ERROR_STOP=1 -q
echo "Restored $FILE into database $DB"
