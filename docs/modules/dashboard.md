# dashboard module (Phase 1, item 9)

No tables. `GET /api/v1/dashboard` calls `GET /api/v1/<module>/summary` for every other discovered module with `app.inject`, forwarding the caller's `cookie`/`authorization`/`x-requested-with` so each module applies the caller's own visibility.

## Endpoints
- `GET /api/v1/dashboard` -> `{ generatedAt, modules: [{module, ok, error?, widgets}], widgets: [{module, key, title, kind, value?, items?}] }`.
- `GET /api/v1/dashboard/summary` -> empty widget list (aggregator; never recursed).

## Behaviour
- Module names come from core `discoverModules(config)` (resolved once); nothing is hard-coded. The dashboard module itself is skipped.
- Tolerant: a module with no `/summary` (404), a non-200, an invalid shape or a >5 s response is reported as `ok:false` with an error and omitted from `widgets`; the rest still render. Failures other than 404 are logged.
- Web: the home page `/` is the single dashboard (`apps/web/src/pages/DashboardPage.tsx`): one request to `GET /api/v1/dashboard`, number widgets as two-column KPI tiles (links to their module), non-empty list widgets as cards, empty lists collapsed into one "All clear" line, refresh button and 5-minute refetch. The old "Overview" page and nav entry are gone (`/dashboard` redirects to `/`); per-module web widget components were removed. A module may still register a web `widgets` entry for something a summary cannot express (chart, quick-add); it renders below the summary cards.

## NOT done
- Summaries are fetched sequentially-parallel per request with no caching; fine for a household, not for scale.
- "Open tasks" appears only when a tasks module (Phase 2) exposes a summary.
- Browser-checked in headless Chromium (mobile and desktop) against a local API.

## Core requests
None (the home page now uses the aggregate).
