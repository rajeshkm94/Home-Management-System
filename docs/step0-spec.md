# Step 0 – Foundations for HomeHub (worker brief)

Source of truth: C:\Users\Rajes\Downloads\HOME_MANAGEMENT_GOAL.md (read it fully first; copy it to F:\Playground\home-mgmt\docs\GOAL.md).
Work only inside F:\Playground\home-mgmt. Windows dev machine, target is Docker (Linux, amd64/arm64), 4 GB RAM small-server profile (services: proxy, api, db only; NO Redis, NO MinIO, NO MQTT).

## Deliver (Step 0 only)
1. Monorepo layout: `apps/api` (FastAPI, Python 3.12, SQLAlchemy 2, Alembic, APScheduler with Postgres job store), `apps/web` (React+TS+Vite+Tailwind+shadcn/ui, PWA manifest + service worker), `deploy/` (Caddyfile, backup scripts placeholder), `docker-compose.yml`, `.env.example`, `README.md`, `Makefile`/scripts.
2. Backend core in `apps/api/app/core/`: config, db session, event bus (in-process pub/sub, `bus.publish("bill.uploaded", payload)`), module loader (each `apps/api/app/modules/<name>/` exposes `register(app, bus, scheduler)`; core auto-discovers them), auth (local accounts, argon2/bcrypt hashing, web cookie session AND token login: short-lived access + refresh token, revocable per device, device list endpoint, per-user API tokens), roles Admin/Adult/Child/Guest in data model, AuditLog, `/health`, structured JSON logs, migrations run automatically at api startup, INR/FY Apr–Mar helpers.
3. Generic building blocks (models + routes under `/api/v1`): Person, Attachment (file linked to any record via entity_type+entity_id, stored on a local-volume storage interface `Storage`, served only through authenticated endpoint), Reminder (one-time + recurring RRULE-lite, snooze, done; APScheduler job that fires due reminders), Tag, Category, Notification + pluggable Notifier interface (email SMTP, ntfy, web push stubs; at least email + ntfy implemented).
4. Seed/CLI: `python -m app.cli create-user` for the 2 admin users.
5. Web shell: login page, authenticated layout with mobile-first bottom nav + sidebar on desktop, dashboard placeholder, API client, a documented place where modules add routes/nav entries (`apps/web/src/modules/<name>/index.ts` exporting routes+nav, auto-collected via import.meta.glob).
6. Docker: multi-stage Dockerfile for api, Caddy serves built web + reverse proxies `/api`, Postgres tuned small (shared_buffers 256MB, max_connections ~20), healthchecks, `restart: unless-stopped`, volumes under `./data`.
7. CI: GitHub Actions workflow (lint + tests + docker build). Tests: pytest for auth, reminders, attachments.
8. Write `docs/MODULE_CONTRACT.md` describing exactly how a feature module (backend + frontend) plugs in, with a tiny working example module `hello` that you then delete or mark as template, so later workers can build modules in parallel without touching core files.

## Constraints
- Do not build any Phase 1 feature module (documents, expenses, etc.) – only core + contract.
- Only edit under F:\Playground\home-mgmt. No git repo exists; run `git init` there.
- Verify: `pytest` passes; `docker compose config` validates; if Docker is available `docker compose up -d --build` and curl `/health`; web `npm run build` succeeds. Report exactly what you ran and what failed.
- Done = the above verified, plus a short summary of file ownership boundaries for parallel module workers.
