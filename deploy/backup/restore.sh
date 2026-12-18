#!/bin/bash
# Restore from the restic repository. Run inside the backup container:
#   docker compose exec backup restore.sh snapshots                    list snapshots
#   docker compose exec backup restore.sh files <snap|latest> <dir>    restore data/files into <dir>/data/files
#   docker compose exec backup restore.sh dump  <snap|latest> <file>   write the pg_dump (-Fc) file to <file>
#   docker compose exec backup restore.sh db    <snap|latest> <dbname> [--overwrite] [--overwrite-live]
#                                                                      restore the dump into a database on the db server
#   docker compose exec backup restore.sh test  [snap|latest]          restore-test into a THROWAWAY Postgres, PASS/FAIL
set -Eeuo pipefail
. /usr/local/bin/lib.sh

DUMP_PATH=/work/dump/homehub.dump      # path of the dump inside every snapshot
FILES_PATH=/data/files                 # path of the attachments inside every snapshot

usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
snap_arg() { echo "${1:-latest}"; }

cmd_snapshots() { restic snapshots --host homehub; }

cmd_files() {
  local snap; snap=$(snap_arg "${1:-}"); local target="${2:?target dir required}"
  mkdir -p "$target"
  restic restore "$snap" --host homehub --target "$target" --include "$FILES_PATH"
  log "files restored to $target$FILES_PATH (copy them into ./data/files on the host with the api stopped)"
}

cmd_dump() {
  local snap; snap=$(snap_arg "${1:-}"); local out="${2:?output file required}"
  restic dump --host homehub "$snap" "$DUMP_PATH" > "$out"
  log "dump written to $out ($(stat -c %s "$out") bytes)"
}

cmd_db() {
  local snap; snap=$(snap_arg "${1:-}"); local db="${2:?database name required}"; shift 2 || true
  local overwrite=no live=no
  for a in "$@"; do case "$a" in --overwrite) overwrite=yes ;; --overwrite-live) overwrite=yes; live=yes ;; *) usage ;; esac; done
  if [ "$db" = "$PGDATABASE" ] && [ "$live" != yes ]; then
    echo "Refusing to restore into the LIVE database '$db'. Stop the api first and pass --overwrite-live (see README)." >&2; exit 2
  fi
  local exists; exists=$(psql -d postgres -Atc "select 1 from pg_database where datname = '$db'")
  if [ "$exists" = 1 ] && [ "$overwrite" != yes ]; then
    echo "Database '$db' exists. Pass --overwrite to replace its contents." >&2; exit 2
  fi
  [ "$exists" = 1 ] || createdb "$db"
  local tmp=/work/restore-db.dump
  restic dump --host homehub "$snap" "$DUMP_PATH" > "$tmp"
  pg_restore --no-owner --no-acl --clean --if-exists --exit-on-error --single-transaction -d "$db" "$tmp"
  rm -f "$tmp"
  log "snapshot $snap restored into database '$db' on $PGHOST"
}

# ---------------------------------------------------------------- restore-test
T_ROOT="${RESTORE_TEST_DIR:-/work/restore-test}"
T_PG="$T_ROOT/pg"            # owned by the postgres user: data dir, socket, log
T_SOCK="$T_PG/sock"
T_DATA="$T_PG/data"
pgbin() { local b; b=$(command -v "$1" 2>/dev/null || ls /usr/libexec/postgresql16/"$1" 2>/dev/null); echo "$b"; }
tpsql() { psql -h "$T_SOCK" -p 5433 -U postgres -d restoretest -v ON_ERROR_STOP=1 -Atc "$1"; }
t_cleanup() {
  [ -d "$T_DATA" ] && su-exec postgres "$(pgbin pg_ctl)" -D "$T_DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$T_ROOT"
}

cmd_test() {
  local snap; snap=$(snap_arg "${1:-}")
  local start; start=$(date +%s); local started_at; started_at=$(now_iso)
  local step=start
  test_fail() {
    log "restore-test FAIL at step '$step'"
    [ -f "$T_PG/pg.log" ] && tail -n 20 "$T_PG/pg.log"
    status_update '.restoreTest = {at: $at, result: "FAIL", snapshotId: $snap, error: $err, durationSec: $d}' \
      --arg at "$started_at" --arg snap "$snap" --arg err "failed at step '$step'" --argjson d "$(( $(date +%s) - start ))" || true
    t_cleanup; echo "RESTORE-TEST: FAIL"; exit 1
  }
  trap test_fail ERR

  exec 9>"$LOCK_FILE"; step=lock; flock -w 3600 9
  status_init
  t_cleanup; mkdir -p "$T_ROOT"

  step=restic_check;   log "restic check"; restic check >/dev/null
  step=snapshot;       local meta; meta=$(restic snapshots --json --host homehub "$snap" | jq -c 'sort_by(.time) | last')
  local snap_id; snap_id=$(echo "$meta" | jq -r '.short_id'); local snap_time; snap_time=$(echo "$meta" | jq -r '.time')
  [ -n "$snap_id" ] && [ "$snap_id" != null ] || { log "no snapshot found"; false; }
  snap=$snap_id
  log "restore-test of snapshot $snap_id taken $snap_time"
  step=restic_restore; restic restore "$snap_id" --target "$T_ROOT/snap" >/dev/null
  local dump="$T_ROOT/snap$DUMP_PATH" files="$T_ROOT/snap$FILES_PATH"
  [ -s "$dump" ] || { log "dump missing from snapshot"; false; }

  step=throwaway_pg
  mkdir -p "$T_DATA" "$T_SOCK"; chown -R postgres:postgres "$T_PG"
  su-exec postgres "$(pgbin initdb)" -D "$T_DATA" -U postgres --auth=trust -E UTF8 >/dev/null
  su-exec postgres "$(pgbin pg_ctl)" -D "$T_DATA" -w -l "$T_PG/pg.log" \
    -o "-p 5433 -c listen_addresses='' -c unix_socket_directories=$T_SOCK -c shared_buffers=32MB -c fsync=off -c max_connections=10" start >/dev/null
  createdb -h "$T_SOCK" -p 5433 -U postgres restoretest
  step=pg_restore
  pg_restore -h "$T_SOCK" -p 5433 -U postgres --no-owner --no-acl --exit-on-error -d restoretest "$dump"
  log "dump restored into throwaway Postgres (socket $T_SOCK, port 5433)"

  step=row_counts
  local problems=() rows_total=0 ntables=0
  local tables; tables=$(tpsql "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'
      and (table_name in ('users', 'people', 'attachments') or table_name like 'documents\_%' or table_name like 'expenses\_%' or table_name like 'bills\_%')
      order by 1")
  for t in $tables; do
    local r l note=""
    r=$(tpsql "select count(*) from \"$t\"")
    l=$(psql -v ON_ERROR_STOP=1 -Atc "select count(*) from \"$t\"")
    if [ "$r" != "$l" ]; then
      # Live data may have grown since the snapshot: compare with rows that existed at snapshot time.
      local hasc; hasc=$(psql -Atc "select 1 from information_schema.columns where table_schema = 'public' and table_name = '$t' and column_name = 'created_at'")
      if [ "$hasc" = 1 ]; then
        local lc; lc=$(psql -v ON_ERROR_STOP=1 -Atc "select count(*) from \"$t\" where created_at <= '$snap_time'::timestamptz")
        if [ "$lc" = "$r" ]; then note=" (live $l: $((l - r)) created after snapshot)"; l=$lc; fi
      fi
    fi
    if [ "$r" = "$l" ]; then printf '  %-28s restored %6s  live %6s  ok%s\n' "$t" "$r" "$l" "$note"
    else printf '  %-28s restored %6s  live %6s  MISMATCH\n' "$t" "$r" "$l"; problems+=("row count $t: restored $r, live $l"); fi
    rows_total=$((rows_total + r)); ntables=$((ntables + 1))
  done
  [ "$ntables" -gt 0 ] || problems+=("no key tables found in the restored dump")

  step=checksums
  local nfiles=0 okfiles=0
  while IFS='|' read -r key sha; do
    [ -n "$key" ] || continue
    nfiles=$((nfiles + 1))
    if [ ! -f "$files/$key" ]; then problems+=("file missing: $key"); continue; fi
    local got; got=$(sha256sum "$files/$key" | cut -d' ' -f1)
    if [ "$got" = "$sha" ]; then okfiles=$((okfiles + 1)); else problems+=("checksum mismatch: $key"); fi
  done < <(tpsql "select storage_key || '|' || sha256 from attachments order by id")
  log "files: $okfiles/$nfiles attachments present with matching sha256"

  trap - ERR
  local result=PASS; [ ${#problems[@]} -eq 0 ] || result=FAIL
  local pj; pj=$(printf '%s\n' "${problems[@]+"${problems[@]}"}" | jq -R . | jq -sc 'map(select(length > 0)) | .[:20]')
  status_update '.restoreTest = {at: $at, result: $res, snapshotId: $snap, snapshotTime: $st, tables: $nt, rows: $rows,
                  files: $nf, filesOk: $ok, problems: $p, durationSec: $d}' \
    --arg at "$started_at" --arg res "$result" --arg snap "$snap_id" --arg st "$snap_time" --argjson nt "$ntables" \
    --argjson rows "$rows_total" --argjson nf "$nfiles" --argjson ok "$okfiles" --argjson p "$pj" --argjson d "$(( $(date +%s) - start ))"
  t_cleanup
  for p in "${problems[@]+"${problems[@]}"}"; do echo "  PROBLEM: $p"; done
  echo "RESTORE-TEST: $result (snapshot $snap_id, $ntables tables, $rows_total rows, $okfiles/$nfiles files verified)"
  [ "$result" = PASS ]
}

case "${1:-}" in
  snapshots) shift; cmd_snapshots "$@" ;;
  files) shift; cmd_files "$@" ;;
  dump) shift; cmd_dump "$@" ;;
  db) shift; cmd_db "$@" ;;
  test|restore-test) shift; cmd_test "$@" ;;
  *) usage ;;
esac
