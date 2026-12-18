STACK CHANGE from the user: the backend is now **Fastify (Node 22 + TypeScript)**, NOT Python/FastAPI. Stop any Python work and redo the backend part of docs/step0-spec.md with this mapping. Everything else in the spec (layout, Docker services proxy/api/db only, web shell, module contract, CI, tests) stays.

- Backend: Fastify 5 + TypeScript (strict), ESM, `apps/api`. Plugins: @fastify/cookie, @fastify/session or signed cookie, @fastify/jwt (access+refresh tokens, revocable per device, device list), @fastify/multipart, @fastify/rate-limit, @fastify/helmet, @fastify/swagger + swagger-ui (OpenAPI spec is the source for the Flutter typed client), fastify-type-provider-zod with Zod schemas for validation.
- DB/migrations: PostgreSQL 16 with Drizzle ORM + drizzle-kit versioned SQL migrations (or Kysely + migrations if you judge it better; pick one and justify in one line). Migrations run automatically at api startup.
- Scheduler/jobs: pg-boss (Postgres-backed, no Redis) in-process for reminders, OCR queue (concurrency 1), backups.
- Auth hashing: argon2 (node `argon2`).
- Modules: `apps/api/src/modules/<name>/index.ts` exporting `register(ctx)` where ctx = { app, bus, db, boss, storage, config }; core auto-discovers via directory scan. Event bus: typed in-process emitter. Module contract doc `docs/MODULE_CONTRACT.md` must reflect this.
- CLI: `npm run cli -- create-user`.
- Logs: pino (built into Fastify), JSON. `/health` endpoint.
- Tests: vitest + fastify.inject; use testcontainers or a docker-compose postgres for DB tests.
- Dockerfile: multi-stage Node 22 alpine/slim, multi-arch.
- Web (React/Vite/Tailwind/shadcn) unchanged; share Zod/OpenAPI types where convenient (npm workspaces at repo root: `apps/api`, `apps/web`, optional `packages/shared`).
- OCR (later module) will use the tesseract CLI binary inside the api image; just ensure the Dockerfile installs tesseract-ocr.
Delete any Python files already created. Update docs/GOAL.md section 3 to say Fastify instead of FastAPI.
