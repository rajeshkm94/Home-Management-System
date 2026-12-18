# dashboard module (Phase 1, item 9)

No tables. `GET /api/v1/dashboard` calls `GET /api/v1/<module>/summary` for every other discovered module with `app.inject`, forwarding the caller's `cookie`/`authorization`/`x-requested-with` so each module applies the caller's own visibility.

## Endpoints
- `GET /api/v1/dashboard` -> `{ generatedAt, modules: [{module, ok, error?, widgets}], widgets: [{module, key, title, kind, value?, items?}] }`.
- `GET /api/v1/dashboard/summary` -> empty widget list (aggregator; never recursed).

## Behaviour
- Module names come from core `discoverModules(config)` (resolved once); nothing is hard-coded. The dashboard module itself is skipped.
- Tolerant: a module with no `/summary` (404), a non-200, an invalid shape or a >5 s response is reported as `ok:false` with an error and omitted from `widgets`; the rest still render. Failures other than 404 are logged.
- Web: `/dashboard` ("Overview", bottom-bar item) shows number widgets as a KPI row and list widgets as cards, refreshes every 5 min.

## NOT done
- The core home page (`DashboardPage`) still renders each module's own card; replacing it with the aggregate is a core change (see request).
- Summaries are fetched sequentially-parallel per request with no caching; fine for a household, not for scale.
- "Open tasks" appears only when a tasks module (Phase 2) exposes a summary.
- Not browser-tested; only API tests and `npm run build`.

## Core requests
- Optional: have `DashboardPage` use `GET /api/v1/dashboard` (or link to `/dashboard`) to avoid duplicate cards.
