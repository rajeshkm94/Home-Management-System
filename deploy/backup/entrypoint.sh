#!/bin/bash
# Backup sidecar entrypoint: write the crontab from env, then sleep in supercronic until a job is due.
set -euo pipefail
. /usr/local/bin/lib.sh

BACKUP_CRON="${BACKUP_CRON:-30 2 * * *}"            # nightly, in $TZ (default Asia/Kolkata)
RESTORE_TEST_CRON="${RESTORE_TEST_CRON:-0 4 1 * *}" # monthly, 1st at 04:00

: "${RESTIC_PASSWORD:?RESTIC_PASSWORD is not set (add it to .env)}"
mkdir -p /work/cache "$(dirname "$STATUS_FILE")"
status_init

cat > /work/crontab <<EOF
$BACKUP_CRON /usr/local/bin/backup.sh
$RESTORE_TEST_CRON /usr/local/bin/restore.sh test
EOF
log "backup sidecar up (TZ=$TZ). schedule:"; cat /work/crontab
exec /usr/bin/supercronic -no-reap -passthrough-logs /work/crontab   # tini (compose init: true) reaps
