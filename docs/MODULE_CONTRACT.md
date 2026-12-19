# Module contract

HomeHub is a modular monolith. A **feature module** (documents, expenses, bills, assets, events, society, dashboard, ...) is one
folder on the backend and one folder on the frontend. Adding a module never requires editing a core file.
The working example is `hello` (template, delete or copy it).

```
apps/api/src/modules/<name>/        # name: lowercase letters, digits, dashes
  index.ts            # REQUIRED  export async function register(ctx)
  schema.ts           # Drizzle tables (prefix every table with "<name>_")
  migrations/         # generated SQL (npm run db:generate -- <name>)
  *.ts                # routes, services, jobs - anything else, private to the module
apps/api/test/<name>.test.ts        # your tests
apps/web/src/modules/<name>/
  index.ts            # REQUIRED  export default defineModule({ id, routes, nav, widgets })
  *.tsx               # pages and components
```

## Ownership rules (this is what makes parallel work safe)

| You may edit | You must NOT edit (ask the core owner / open a core change) |
|---|---|
| `apps/api/src/modules/<your-name>/**`, `apps/api/test/<your-name>*.test.ts` | `apps/api/src/core/**`, `apps/api/drizzle/core/**`, `apps/api/src/server.ts` |
| `apps/web/src/modules/<your-name>/**` | `apps/web/src/{lib,components,pages,router.tsx,main.tsx}`, `apps/web/src/modules/{registry,types}.ts` |
| `docs/modules/<your-name>.md` (optional) | `docker-compose.yml`, `deploy/**`, `.github/**`, root/package `package.json` dependency lists* |

\* If you need a new npm dependency, add it only to the package.json of the app you work in and say so in your PR; lockfile conflicts are resolved by re-running `npm install`.

Modules never import from other modules. They talk through the **event bus**, the **generic building blocks** (below) and the public REST API.

## Backend

### `register(ctx)`
`apps/api/src/modules/<name>/index.ts` is discovered automatically at startup (folders starting with `_` are ignored).

```ts
import type { ModuleContext } from '../../core/modules.js';
export async function register({ name, app, bus, db, boss, storage, notifiers, config }: ModuleContext) { ... }
```

| ctx | what it is |
|---|---|
| `app` | Fastify instance **scoped to `/api/v1/<name>`**, with Zod type provider. Login is required on every route automatically (`onRequest` hook). Declare `app.get('/items', ...)` => `GET /api/v1/<name>/items`. Use `onRequest: app.requireRole('admin','adult')` for write routes. `req.auth.user` is the caller. |
| `bus` | in-process typed event bus: `bus.publish('bill.uploaded', {...})`, `bus.on('bill.*', handler)` |
| `db` | Drizzle database (Postgres). Import core tables from `../../core/db/schema.js`. |
| `boss` | job queue (pg-boss): `boss.work(queue, handler)` (concurrency 1), `boss.schedule(queue, cron)`, `boss.send(queue, data)`. **Queue names must start with `<name>.`** Handlers must be idempotent. |
| `storage` | file storage interface (local volume). Normally you do not use it directly: use attachments. |
| `notifiers` | `notifiers.dispatch(recipient, {title, body}, ['email','ntfy'])` |
| `config` | parsed environment |

### Routes and validation
Use Zod schemas for `body`, `querystring`, `params` **and `response`** - they generate the OpenAPI spec (`/api/docs`,
`npm run openapi -w apps/api` -> `docs/openapi.json`) that the Flutter client is generated from. Dates on the wire are ISO strings:
wrap rows with `jsonify(row)` from `core/http.js`. Errors: `throw new HttpError(404, 'msg')` or `notFound()`.
Money is stored as **integer paise**; helpers in `core/fy.ts` (`formatInr`, `toPaise`, `fyOf` = Apr-Mar financial year).

### Database and migrations
1. Define tables in `schema.ts` (`pgTable('<name>_things', ...)`). FKs to core tables (`users`, `people`) are allowed; never FK into another module.
2. `npm run db:generate -- <name> --name add_things` writes SQL to `src/modules/<name>/migrations/`. Commit it.
3. At startup the core applies core migrations, then each module's, each in its own history table (`__migrations_<name>`). Never edit an applied migration; add a new one. After a schema change, run `npm run db:generate` and commit the migration; there is no automatic check.

### Events
Add event types to the shared typed map from your own file - no core edit:
```ts
declare module '../../core/events.js' { interface EventMap { 'bill.uploaded': { billId: number } } }
```
Naming: `<module>.<past_tense>`. Handlers are fire-and-forget; errors are logged and never reach the publisher.
Core events: `reminder.due`, `attachment.created`, `attachment.deleted`, `user.created`.

### Generic building blocks (reuse, do not rebuild)
All under `/api/v1`, link to any record with `entityType` (your module/table name, e.g. `"bill"`) + `entityId` (string).

| Block | Endpoints | From a module |
|---|---|---|
| Person | `/people` | FK `people.id`; `payerId`, `ownerPersonId`, ... |
| Attachment | `POST /attachments` (multipart: `entityType`, `entityId`, `visibility`, `file`), `GET /attachments?entityType&entityId`, `GET /attachments/:id/download`, `DELETE` | listen to `attachment.created`; call `deleteAttachmentsFor(db, storage, type, id)` when you delete a record |
| Reminder | `/reminders` (+ `/snooze`, `/done`), one-time or `rrule` (`FREQ=MONTHLY;BYMONTHDAY=5`) | `createReminder(db, {ownerUserId, title, dueAt, rrule, entityType, entityId, channels})` from `core/reminders.js`; subscribe to `reminder.due` |
| Tag | `/tags`, `PUT /entities/:type/:id/tags` | |
| Category | `/categories?kind=<name>` | use `kind` = your module name |
| Notification | `/notifications` (in-app inbox); delivery via notifiers email/ntfy | insert `notifications` rows or fire a reminder |
| AuditLog | `GET /audit` (admin) | `audit(db, {userId, action: '<name>.created', entityType, entityId})` for sensitive actions |

Visibility: private data (health, personal documents) must check `req.auth.user` yourself; attachments support `visibility: 'private'`.
If your records can be private, call `ctx.guardAttachments('<entityType>', (entityId, user) => canSee(...))` in `register()`. Core then only lets a user list, download, upload to or delete that record's files when your guard returns true, regardless of the attachment's own flag or the user's role (both household users are Admins, so the plain `visibility` flag is not enough). See `modules/documents`.

### Tests
`apps/api/test/<name>.test.ts`, using `makeApp()` from `test/helpers.ts` (embedded Postgres via PGlite, fake notifier, in-memory job queue):
```ts
const t = await makeApp(); await t.addUser('a@x.test'); const { headers } = await t.login('a@x.test');
const r = await t.app.inject({ url: '/api/v1/<name>/items', headers });
```
`npm test` must stay green. Test-only modules set `export const template = true` (loaded only when `HOMEHUB_LOAD_TEMPLATE_MODULES=true`, which tests enable).

## Frontend

`apps/web/src/modules/<name>/index.ts` is collected by `import.meta.glob` in `src/modules/registry.ts`:

```ts
import { Receipt } from 'lucide-react';
import { defineModule } from '../types';
export default defineModule({
  id: 'expenses',
  routes: [{ path: '/expenses', lazy: async () => ({ Component: (await import('./ExpensesPage')).default }) }],   // absolute paths
  nav:    [{ to: '/expenses', label: 'Expenses', icon: Receipt, order: 20, primary: true }],   // primary => mobile bottom bar (max 3 shown)
  widgets:[{ id: 'expenses-month', title: 'This month', order: 20, component: MonthSpendCard }], // dashboard cards
});
```
Routes render inside the authenticated layout (sidebar on desktop, bottom nav on phones; non-primary items appear under "More").
Use `api.get/post/patch/delete/upload` from `@/lib/api` (cookie session + CSRF header handled), TanStack Query for data (query keys start with your module id),
shadcn/ui components from `@/components/ui`, `formatInr`/`fyOf` from `@/lib/format`. Nav `order` ranges: 0 core, 10-90 Phase 1 modules (documents 10, expenses 20, bills 30, assets 40, events 50, society 60), 900+ templates.

## Adding a module: checklist
1. `cp -r apps/api/src/modules/hello apps/api/src/modules/<name>`; remove `export const template = true`; rename tables/queues/routes; delete `migrations/` and regenerate (`npm run db:generate -- <name> --name init`).
2. `cp -r apps/web/src/modules/hello apps/web/src/modules/<name>`; remove `template: true`; edit routes/nav.
3. Write tests; `npm run lint && npm test && npm run build`.
4. Delete the `hello` module only once real modules exist (it is skipped in production anyway).
