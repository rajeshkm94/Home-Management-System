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
If `HOMEHUB_NTFY_URL` is an address phones cannot reach (e.g. a Docker-internal name), also set `HOMEHUB_NTFY_PUBLIC_URL`.

## Android app
A Flutter app in [`apps/mobile`](apps/mobile/README.md) (Android 7.0+, installed as a signed APK, no Play Store): scan bills and
documents, add expenses, reminders, calendar and assets, an offline queue, ntfy notifications and an app lock. It uses the same API
(token login bound to a revocable device). Install, first sign-in, notifications and release signing: [`apps/mobile/README.md`](apps/mobile/README.md).
```bash
make mobile-test                # flutter analyze + flutter test
make mobile-apk                 # release APK -> apps/mobile/build/app/outputs/flutter-apk/app-release.apk
make dart-models                # after an API change: regenerate docs/openapi.json and the app's models
```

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
npm run smoke                   # API smoke test against the running stack (BASE, EMAIL, PASSWORD env vars)
```
Dev tip: set `HOMEHUB_LOAD_TEMPLATE_MODULES=true` to load the `hello` example module.

There is no CI. Before you push a change, run what it touches:
```bash
npm run lint && npm test && npm run build                          # API and web
npm run openapi -w apps/api && node scripts/gen-dart-models.mjs    # after an API change: refresh the spec and the app's models
cd apps/mobile && flutter analyze && flutter test                  # after an app (or API) change
npm run e2e                                                        # browser tests against the running stack
```

## Layout
```
apps/api    Fastify API: src/core (auth, db, events, jobs, notifiers, storage), src/modules/<name>, drizzle/ (core migrations)
apps/web    React PWA: src/{lib,components,pages}, src/modules/<name>
apps/mobile Flutter Android app: lib/{api,core,features}, android/ (see apps/mobile/README.md)
apps/e2e    Playwright end-to-end tests
scripts/    smoke.mjs (API smoke test), gen-dart-models.mjs (docs/openapi.json -> apps/mobile/lib/api/models.g.dart)
deploy/     Caddyfile, proxy Dockerfile, backup/ (backup sidecar: backup.sh, restore.sh)
docs/       GOAL.md, MODULE_CONTRACT.md, openapi.json (generated by `npm run openapi -w apps/api`; source for the app's models)
```

## Security notes
Argon2id passwords; web session = httpOnly SameSite cookie + `X-Requested-With` check; mobile = 15-min JWT + rotating refresh token bound to a revocable device (reuse of an old refresh token revokes the device; the token just replaced may be retried within 60 s, so a response lost on a flaky network does not sign the phone out, but the token that response carried is then dead); revoking a device kills its access token at once;
POSTs may carry an `Idempotency-Key` header: the first successful response is kept per user for 24 h and replayed (`Idempotent-Replay: true`) instead of running the request again, so the app's offline queue never saves twice; per-user API tokens (`hht_...`, hashed, revocable);
files only via authenticated download (non-image/PDF always forced to download); login rate-limited; no ports beyond 80/443.
