#!/bin/bash
# Nightly backup: pg_dump -Fc of the live db + restic snapshot of the dump and /data/files, then retention.
# Run by hand:  docker compose exec backup backup.sh
set -Eeuo pipefail
. /usr/local/bin/lib.sh

DUMP_DIR=/work/dump
DUMP="$DUMP_DIR/homehub.dump"
KEEP="${BACKUP_KEEP:---keep-daily 7 --keep-weekly 4 --keep-monthly 12}"
START=$(date +%s)
STARTED_AT=$(now_iso)
STEP=start

fail() {
  local msg="backup failed at step '$STEP' (exit $1)"
  log "ERROR: $msg"
  status_update '.lastRun = {at: $at, ok: false, step: $step, durationSec: $d} | .lastFailure = {at: $at, error: $msg}' \
    --arg at "$STARTED_AT" --arg step "$STEP" --arg msg "$msg" --argjson d "$(( $(date +%s) - START ))" || true
  rm -f "$DUMP"
  exit "$1"
}
trap 'fail $?' ERR

mkdir -p "$DUMP_DIR" /work/cache
exec 9>"$LOCK_FILE"
STEP=lock; flock -w 3600 9   # wait for a running restore-test / backup to finish
status_init

STEP=repo; ensure_repo

STEP=pg_dump
log "pg_dump -Fc $PGDATABASE@$PGHOST"
pg_dump -Fc -Z 6 -f "$DUMP.tmp"
mv "$DUMP.tmp" "$DUMP"
DUMP_BYTES=$(stat -c %s "$DUMP")
log "dump: $DUMP_BYTES bytes"

STEP=restic_backup
log "restic backup $DUMP_DIR /data/files"
SUMMARY=$(restic backup --json --host homehub --tag nightly "$DUMP_DIR" /data/files | jq -c 'select(.message_type == "summary")')
SNAP=$(echo "$SUMMARY" | jq -r '.snapshot_id')
if [ -z "$SNAP" ] || [ "$SNAP" = null ]; then false; fi
log "snapshot $SNAP: $(echo "$SUMMARY" | jq -c '{files: .total_files_processed, bytes: .total_bytes_processed, added: .data_added}')"

STEP=restic_forget
# shellcheck disable=SC2086
restic forget --prune --host homehub $KEEP

STEP=status
SNAPS=$(restic snapshots --json --host homehub | jq 'length')
REPO_BYTES=$(( $(du -sk /repo | cut -f1) * 1024 ))
FREE=$(repo_free_gb); FREE=${FREE:-null}
rm -f "$DUMP"
status_update '.lastRun = {at: $at, ok: true, step: "done", durationSec: $d}
  | .lastSuccess = {at: $at, snapshotId: $snap, sizeBytes: $s.total_bytes_processed, files: $s.total_files_processed,
                    addedBytes: $s.data_added, dumpBytes: $dump, repoBytes: $repo, snapshots: $snaps}
  | .repoFreeGb = $free' \
  --arg at "$STARTED_AT" --arg snap "$SNAP" --argjson s "$SUMMARY" --argjson dump "$DUMP_BYTES" \
  --argjson repo "$REPO_BYTES" --argjson snaps "$SNAPS" --argjson d "$(( $(date +%s) - START ))" \
  --argjson free "$FREE"
log "backup OK: snapshot $SNAP, $SNAPS snapshots kept, repo $REPO_BYTES bytes"
