#!/usr/bin/env bash
# Backs up the VyaparVoice database to a timestamped, compressed file in ./backups.
# Usage (from the VyaparVoice folder):  bash scripts/backup-db.sh
# Keep copies off the server too (for example, a second disk or cloud storage).
set -euo pipefail

CONTAINER="${DB_CONTAINER:-vyaparvoice-db}"
DB="${DB_NAME:-vyaparvoice}"
USER="${DB_USER:-vyapar}"
DEST="$(dirname "$0")/../backups"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$DEST/vyaparvoice-$STAMP.sql.gz"

mkdir -p "$DEST"
docker exec "$CONTAINER" pg_dump -U "$USER" -d "$DB" --no-owner --clean --if-exists | gzip > "$FILE"

# A backup that is empty or truncated is worse than none: check it before reporting success.
SIZE=$(wc -c < "$FILE")
if [ "$SIZE" -lt 1000 ]; then
  echo "Backup looks too small ($SIZE bytes): $FILE" >&2
  exit 1
fi
echo "Backup written: $FILE ($SIZE bytes)"
