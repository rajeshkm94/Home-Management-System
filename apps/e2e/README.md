# HomeHub end-to-end tests (Playwright)

Drives the real web UI of a **running** stack, one test per key flow, on two Chromium projects:
`desktop` (Desktop Chrome) and `mobile` (Pixel 7 viewport).

| Spec | Flow |
|---|---|
| `auth.spec.ts` | login (bad password, redirect back), logout revokes the session |
| `people.spec.ts` | add a family member |
| `documents.spec.ts` | add a document with expiry + PDF, find it by search, download the file |
| `expenses.spec.ts` | add an expense, see it in the list and in this month's total on the home dashboard |
| `bills.spec.ts` | scan a generated bill PDF, OCR pre-fills amount / due date / units, confirm and save |
| `assets.spec.ts` | add an asset with warranty, days-left shown |
| `society.spec.ts` | add a one-off society due (special levy), mark it paid with a receipt no. |
| `events.spec.ts` | add an event, see it on the month calendar and in the agenda |
| `dashboard.spec.ts` | home dashboard shows a widget per module with fresh records |

## Run

```sh
npm ci --prefix apps/e2e && npx --prefix apps/e2e playwright install chromium   # once (root: npm run e2e:install)
docker compose up -d                                                           # the stack must be running
npm run e2e                                                                    # = npx playwright test in apps/e2e
npx --prefix apps/e2e playwright show-report apps/e2e/playwright-report
```

Environment: `BASE_URL` (default `http://localhost`), `E2E_EMAIL` / `E2E_PASSWORD` (default the smoke admin
`smoke@homehub.local` / `smoke-test-pass-123`; create it with
`docker compose exec -T api node dist/cli.js create-user --email=smoke@homehub.local --name="Smoke Test admin" --role=admin --password=smoke-test-pass-123`).

- Every record is named `E2E ...`; they are deleted before and after a run (`E2E_KEEP_DATA=1` keeps them).
  Family members cannot be deleted (no API), see FINDINGS.md.
- Tests run one at a time (`workers: 1`) because they share one household and check exact totals.
- The browser runs in `Asia/Kolkata` like the server, so "today" matches.
- Selectors are accessible ones (role, label, placeholder, text). `field()` in `tests/helpers.ts` finds a control
  by its label and falls back to the control right after an unlinked `<label>` (FINDINGS.md F-01).
- The API smoke test is separate: `node scripts/smoke.mjs` (`BASE`, `EMAIL`, `PASSWORD`, `KEEP=1`).
