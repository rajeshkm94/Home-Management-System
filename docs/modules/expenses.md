# Expenses module

Backend `apps/api/src/modules/expenses`, web `apps/web/src/modules/expenses`. Tables: `expenses_expenses`, `expenses_budgets`, `expenses_recurring`. Money is integer paise.

## Endpoints (`/api/v1/expenses`)
- `GET /` (filters `from,to,categoryId,payerId,method,q,limit,offset`) -> `{total,totalPaise,items}`; `POST /`; `GET|PATCH|DELETE /:id` (delete also removes attachments).
- Receipt photo: core `POST /attachments` with `entityType=expense`, `entityId=<id>` (the web form does this).
- Budgets: `GET /budgets`, `PUT|DELETE /budgets/:categoryId` (one monthly amount per category).
- Reports: `GET /report/month?month=YYYY-MM` (budget vs actual per category), `/report/trend?months=12`, `/report/payers?month=`.
- Recurring: `GET|POST /recurring`, `PATCH|DELETE /recurring/:id`, `POST /recurring/run`. Uses core RRULE-lite; queue `expenses.generate-recurring` runs daily 00:10 IST. Back-dated start dates are generated immediately; unique (recurring_id, date) makes it idempotent.
- Import: `POST /import/preview` (CSV text -> headers, sample rows, suggested mapping), `POST /import/commit` (mapping, dateFormat, `dryRun`). Only debits become expenses. Duplicate = same date + amount + normalised description (hash); n-th identical row in a file is a duplicate only if the DB already has >= n.
- Export: `GET /export?format=csv|json&from&to` (CSV cells starting `= + @` are neutralised).
- `GET /summary` dashboard widgets: `month-spend`, `budget-used`, `recent`.

Categories are core `categories` with `kind=expense`; 16 defaults are inserted at startup (idempotent).
Visibility: `isPrivate` expenses are visible only to their creator in list, reports, export and summary (admin included).

## Web list
The list tab shows one month at a time (month picker, default this month; "All months" toggles it off) and its header reads "Total for <Month YYYY>: ₹X · N expenses" ("(filtered)" when search/category is set), using `GET /expenses?from&to`.

## Events
Publishes `expense.created { expenseId, amountPaise, categoryId, payerId, spentOn, source: manual|import|recurring }`.

## Dependency
Added `recharts` to `apps/web/package.json` (lockfile updated by `npm install`).

## Not done / not verified
- No Playwright/browser check of the UI; only `tsc` + `vite build`. Charts and forms were never rendered.
- No test for the event payload itself or the receipt upload path (relies on core attachments).
- Budgets are one flat monthly amount per category (no per-month overrides, no rollover).
- Resuming a paused recurring expense back-fills the missed occurrences.
- Bank CSV: one "category for all" per import, no per-row categorisation rules; no XLSX/PDF statements.
- Private flag is not applied to bank-import rows individually (import uses `isPrivate=false`).
- Core requests: none. Note `npx tsc --noEmit` in apps/api currently fails in `test/core.test.ts` (another worker's file, not expenses).
