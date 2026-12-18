# HomeHub

Private, self-hosted family home management (documents, money, health, events, assets). Runs on a small home server in Docker; data stays on your disk.
Full goal and decisions: [`docs/GOAL.md`](docs/GOAL.md). How to add features: [`docs/MODULE_CONTRACT.md`](docs/MODULE_CONTRACT.md).

**Stack:** Fastify 5 + TypeScript, Drizzle ORM, PostgreSQL 16, pg-boss (jobs, no Redis), React + Vite + Tailwind + shadcn/ui PWA, Caddy. Services: `proxy`, `api`, `db`.

## Run on the server
```bash
make init                       # creates data/ folders and .env
$EDITOR .env                    # set POSTGRES_PASSWORD and HOMEHUB_SECRET_KEY (openssl rand -base64 48)
make up                         # docker compose up -d --build
make create-user                # run twice: one admin account each
```
Open `http://<server-ip>/`. `curl http://<server-ip>/health` should return `{"status":"ok",...}`.
On Linux, if the api cannot write files: `sudo chown -R 1000:1000 data/files`.

Upgrade: `git pull && docker compose up -d --build` (migrations run automatically at api start).
HTTPS: set `SITE_ADDRESS=homehub.lan`, `CADDY_TLS=tls internal` and `HOMEHUB_COOKIE_SECURE=true`, or use `tailscale serve` (see `deploy/Caddyfile`).
Notifications: set SMTP and/or `HOMEHUB_NTFY_*` in `.env`; each user can override topic/email in their profile.

## Backups and restore
The `backup` service (`deploy/backup/`, Alpine + restic + supercronic, ~5 MB RAM when idle) runs every night at 02:30 `Asia/Kolkata`:
`pg_dump -Fc` of the database plus `data/files`, as one restic snapshot in `BACKUP_DIR` (default `./backups`), then
`restic forget --prune --keep-daily 7 --keep-weekly 4 --keep-monthly 12`. On the 1st of each month at 04:00 it runs a restore-test.
- **Put `BACKUP_DIR` on another disk or partition** (e.g. `BACKUP_DIR=/mnt/backup/homehub`), never inside `data/`. Copy it off the box now and then too.
- **`RESTIC_PASSWORD`** in `.env` (`openssl rand -base64 32`) encrypts the repository. Keep a copy in a password manager: without it the backups cannot be read.
- Schedules: `BACKUP_CRON`, `RESTORE_TEST_CRON`, `BACKUP_TZ` in `.env`.
- Status: `curl http://<server>/health` shows `backup.status` = `ok` / `stale` (no success in `HOMEHUB_BACKUP_STALE_HOURS`, 36) / `failed`.
  Admins get an ntfy/email alert (and an in-app notification) when a backup or restore-test fails, when backups go stale, and when free
  space on the data or backup disk drops below `HOMEHUB_DISK_ALERT_GB` (10); each alert at most once a day.

```bash
docker compose exec backup backup.sh                       # back up now
docker compose exec backup restore.sh test                 # restore-test: latest snapshot into a throwaway Postgres; prints PASS/FAIL
docker compose exec backup restore.sh snapshots            # list snapshots
docker compose exec backup restore.sh files latest /repo/restore    # files -> $BACKUP_DIR/restore/data/files on the host
docker compose exec backup restore.sh dump  latest /repo/homehub.dump
docker compose exec backup restore.sh db    latest homehub_check    # into a NEW database on the db server, to inspect
```
The restore-test restores into a temporary Postgres inside the backup container (never the live one), compares row counts of
`users`, `people`, `attachments`, `documents_*`, `expenses_*`, `bills_*` with the live database (rows created after the snapshot are allowed for),
and checks every attachment file against its stored sha256.

**Full restore after a disk loss** (new box, same `.env` incl. `RESTIC_PASSWORD`, `BACKUP_DIR` pointing at the backups):
```bash
docker compose up -d db backup && docker compose stop api proxy
docker compose exec backup restore.sh db latest homehub --overwrite-live     # replaces the live database
docker compose exec backup restore.sh files latest /repo/restore
cp -a "$BACKUP_DIR/restore/data/files/." data/files/ && sudo chown -R 1000:1000 data/files   # Linux
docker compose up -d
```
Without the backup service: `restic -r <BACKUP_DIR> restore latest --target /tmp/r` works with a plain restic install.

## Develop (Node >= 20, Node 22 in Docker)
```bash
npm install
make dev-db                     # Postgres in Docker (or any Postgres; see HOMEHUB_DATABASE_URL)
export HOMEHUB_DATABASE_URL=postgres://homehub:<POSTGRES_PASSWORD>@localhost:5432/homehub   # needs a published db port or local Postgres
npm run dev:api                 # http://localhost:8000  (OpenAPI UI: /api/docs)
npm run dev:web                 # http://localhost:5173  (proxies /api)
npm run cli -w apps/api -- create-user
npm test                        # no database needed (PGlite)
npm run lint && npm run build
```
Dev tip: set `HOMEHUB_LOAD_TEMPLATE_MODULES=true` to load the `hello` example module.

## Layout
```
apps/api    Fastify API: src/core (auth, db, events, jobs, notifiers, storage), src/modules/<name>, drizzle/ (core migrations)
apps/web    React PWA: src/{lib,components,pages}, src/modules/<name>
deploy/     Caddyfile, proxy Dockerfile, backup/ (backup sidecar: backup.sh, restore.sh)
docs/       GOAL.md, MODULE_CONTRACT.md, openapi.json (generated; source for the Flutter client)
```

## Security notes
Argon2id passwords; web session = httpOnly SameSite cookie + `X-Requested-With` check; mobile = 15-min JWT + rotating refresh token bound to a revocable device (reuse of an old refresh token revokes the device); per-user API tokens (`hht_...`, hashed, revocable);
files only via authenticated download (non-image/PDF always forced to download); login rate-limited; no ports beyond 80/443.
