# E2E findings (Step 2 hardening)

All nine key flows work in the UI of the build that was running on 2026-12-18. **No test is marked `test.fixme`.**
The items below are problems or risks found while writing the tests. Each one names its evidence.

## F-01 Form labels are not linked to their inputs (accessibility)

- **Where:** in the deployed build, the forms on People (Add), Documents (Add), Assets (Add), Calendar (New event) and Bills (`/bills/new`).
  Expenses (labels wrap their inputs) and Login (`htmlFor`) are fine.
- **Steps:** open `/people` and click **Add**. In Playwright, `page.getByLabel('Name')` finds nothing. A screen reader
  announces each input without its name.
- **Expected:** every control is named by its label (`<Label htmlFor>` + `id`, or a wrapping `<label>`).
- **Actual:** `<Label>` and `<Input>` are siblings with no `htmlFor`/`id`. A probe script checked 14 fields on
  those five forms and all 14 were "NOT linked". Expenses "Amount (₹)" and "What for" were linked.
- **Test impact:** `field()` in `tests/helpers.ts` tries `getByLabel` first. When that finds nothing, it takes the control
  right after the label text. The fallback stops being used once the web worker's linked labels
  (`apps/web/src/components/ui/field.tsx`) are deployed. Nothing else needs to change.
- **Also:** in Society > Special levy the date input has no label or placeholder (aria snapshot: `textbox: 2026-12-18`).
  The "Generate dues" inputs are named only by their placeholders.

## F-02 Society: no form for a single maintenance due

- Only two ways exist to add a due: **Generate dues** (creates many monthly or quarterly dues, all with the same title)
  and **Special levy** (one due with a title). To add one maintenance due you must use "levy", and that marks it
  `kind: levy`. The test uses Special levy.
- Mark paid uses `window.prompt` for the receipt number, and Delete uses `window.confirm`. Both work, but on a phone
  they look like native browser dialogs, not app UI. The test answers the prompt.

## F-03 Family members cannot be deleted

- The people module has no `DELETE /api/v1/people/profiles/:id`, and the UI has no delete. Every e2e run therefore leaves two
  `E2E Kid ...` profiles behind (one per project), and every `scripts/smoke.mjs` run leaves one `Smoke Child`.
  All other e2e and smoke records are removed. Suggested fix: add delete or archive for profiles that have no login.

## F-04 Expenses list header is an all-time total

- The Expenses list shows `N expenses · ₹X` for **every** expense (with filters applied), not for this month.
  "This month's total" appears only on the home dashboard, so the test checks it there. It reads the month total
  from `/api/v1/expenses/report/month`, adds an expense in the UI, and expects the dashboard to show the old total
  plus the new amount. The list could also show a "this month" figure.

## F-05 API silently ignores unknown fields (smoke script bug found)

- `scripts/smoke.mjs` created its asset with `warrantyExpiresOn`, but the API field is `warrantyExpiry`. The API dropped
  the unknown key and returned 201, so the smoke test passed while saving no warranty. The smoke script is fixed and
  now asserts that the warranty was saved. Rejecting unknown keys (strict zod objects) would catch typos like this.

## F-06 FIXED: file-upload folder permissions on a Linux host

- Fixed by the coordinator: `apps/api/docker-entrypoint.sh` starts as root, chowns `/data/files` to `node` only when it is not already owned, then drops to `node` with `setpriv`. Verified with a root-owned volume (owner root -> node, upload dir writable, process uid 1000). The CI chown workaround was removed so CI exercises the entrypoint.

Original report:

- The api image runs as `node` (uid 1000) and bind-mounts `./data/files`. On Linux, Docker creates a missing bind
  folder as root, so uploads could fail with EACCES. Docker Desktop on Windows, where this run was done, does not show the
  problem. CI therefore runs `mkdir -p data/files && sudo chown -R 1000:1000 data/files` before `docker compose up`.
  The install docs or an entrypoint should do the same (the Docker worker owns this).

## Environment note (not a product bug)

- Two runs during development failed because the api container was being restarted by the parallel Docker work:
  502 or 503 from Caddy, and sessions lost mid-test. Re-running on a stable stack passed. CI starts its own
  stack, so this cannot happen there.
