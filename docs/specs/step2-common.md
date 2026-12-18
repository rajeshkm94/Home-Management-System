# Step 2 (Hardening) - common brief for every worker (HomeHub)
Repo: F:\Playground\home-mgmt (git, branch main, pushed to GitHub). Read FIRST: docs/GOAL.md (sections 6, 7, 8 small-server profile), README.md, docs/MODULE_CONTRACT.md.
Stack: Fastify 5/TS API (apps/api), React+Vite PWA (apps/web), Postgres 16, Caddy proxy, docker-compose.yml with services db, api, proxy. Local Node is 20 (Docker uses 22).
State: Step 0 and Phase 1 (people, documents, expenses, bills, assets, society, events, dashboard) are built; 75 vitest tests pass; the Docker stack is RUNNING NOW at http://localhost with test admin `smoke@homehub.local` / `smoke-test-pass-123`. `scripts/smoke.mjs` is an end-to-end API smoke test (34 checks) against it.
Gotchas: cookie-authenticated writes need header `X-Requested-With: homehub` (CSRF guard). Building the api and proxy images in parallel crashed Docker Desktop on this machine: ALWAYS build one at a time (`docker compose build api && docker compose build proxy`).
Three workers run in parallel in this same folder. Edit ONLY the files your brief gives you. Do NOT git commit or push (the coordinator commits). Do not run `git add -A`, `git stash`, `git checkout` or anything that changes other files.
Evidence: report exactly what you ran and the result, and honestly list what is not verified.
