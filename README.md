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
deploy/     Caddyfile, proxy Dockerfile, backup placeholder
docs/       GOAL.md, MODULE_CONTRACT.md, openapi.json (generated; source for the Flutter client)
```

## Security notes
Argon2id passwords; web session = httpOnly SameSite cookie + `X-Requested-With` check; mobile = 15-min JWT + rotating refresh token bound to a revocable device (reuse of an old refresh token revokes the device); per-user API tokens (`hht_...`, hashed, revocable);
files only via authenticated download (non-image/PDF always forced to download); login rate-limited; no ports beyond 80/443.
