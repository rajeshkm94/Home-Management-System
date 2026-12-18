#!/bin/bash
# Shared helpers for backup.sh / restore.sh. Sourced, not run.

STATUS_FILE="${STATUS_FILE:-/status/backup-status.json}"
LOCK_FILE="${LOCK_FILE:-/work/.backup.lock}"

log() { echo "[$(date -Iseconds)] $*"; }
now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# Merge a jq expression into the status file atomically. Usage: status_update '.lastRun = $v' --argjson v '{...}'
status_update() {
  local expr="$1"; shift
  mkdir -p "$(dirname "$STATUS_FILE")"
  (
    flock 8
    local cur='{}'
    [ -s "$STATUS_FILE" ] && cur="$(cat "$STATUS_FILE")"
    echo "$cur" | jq "$@" "$expr" > "$STATUS_FILE.tmp" && chmod 644 "$STATUS_FILE.tmp" && mv "$STATUS_FILE.tmp" "$STATUS_FILE"
  ) 8>"$STATUS_FILE.lock"
}

# Create the status file once, so the api can tell "never ran yet" (grace period) from "backup container missing".
status_init() {
  [ -s "$STATUS_FILE" ] && return 0
  status_update '. + {version: 1, createdAt: $now, lastRun: null, lastSuccess: null, lastFailure: null, restoreTest: null}' --arg now "$(now_iso)"
}

repo_free_gb() { df -Pk /repo 2>/dev/null | awk 'NR==2 { printf "%.1f", $4 / 1048576 }'; }

ensure_repo() {
  : "${RESTIC_PASSWORD:?RESTIC_PASSWORD is not set (add it to .env)}"
  if ! restic cat config >/dev/null 2>&1; then
    log "initialising restic repository at $RESTIC_REPOSITORY"
    restic init
  fi
}
