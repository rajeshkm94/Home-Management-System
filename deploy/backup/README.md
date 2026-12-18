# Backup sidecar

Image for the `backup` service in `docker-compose.yml`. Usage, restore steps and alerts: see the
"Backups and restore" section of the top-level `README.md`.

| File | What |
|---|---|
| `Dockerfile` | Alpine 3.21 + postgresql16(-client), restic, supercronic, jq, su-exec |
| `entrypoint.sh` | writes `/work/crontab` from `BACKUP_CRON` / `RESTORE_TEST_CRON` (in `TZ`), then idles in supercronic |
| `backup.sh` | `pg_dump -Fc` -> `restic backup /work/dump /data/files` -> `restic forget --prune` (7 daily, 4 weekly, 12 monthly) |
| `restore.sh` | `snapshots`, `files`, `dump`, `db`, `test` (restore-test into a throwaway Postgres on a unix socket, PASS/FAIL) |
| `lib.sh` | status-file helpers |

Mounts: `/repo` = `${BACKUP_DIR}` (restic repository), `/data/files` (read-only), `/status` = `backup-status` volume.
After every run the scripts update `/status/backup-status.json`; the api reads it (read-only mount) for `/health` and alerts:

```json
{ "version": 1, "createdAt": "...",
  "lastRun":     { "at": "...", "ok": true, "step": "done", "durationSec": 17 },
  "lastSuccess": { "at": "...", "snapshotId": "...", "sizeBytes": 214277, "files": 4, "addedBytes": 0, "dumpBytes": 153477, "repoBytes": 90112, "snapshots": 7 },
  "lastFailure": { "at": "...", "error": "backup failed at step 'pg_dump' (exit 1)" },
  "restoreTest": { "at": "...", "result": "PASS", "snapshotId": "1cc53758", "tables": 9, "rows": 11, "files": 3, "filesOk": 3, "problems": [] },
  "repoFreeGb": 812.4 }
```
Backup and restore-test share a lock, so they never run at the same time. Times in the file are UTC.
