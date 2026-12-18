# society module (Phase 1, item 5)

Tables: `society_dues`, `society_notices`, `society_contacts`. Money = integer paise.

## Endpoints (`/api/v1/society`)
- Dues: `GET /dues?status&kind`, `GET/PATCH/DELETE /dues/:id`, `POST /dues`, `POST /dues/generate` (monthly|quarterly, `firstPeriodStart`, `count`, `amountPaise`, `dueDayOfMonth`; idempotent per period), `POST /dues/:id/pay`, `POST /dues/:id/unpay`. `kind=levy` is a special levy. Responses include computed `overdue`.
- Notices: `GET/POST /notices`, `PATCH/DELETE /notices/:id` (pinned first). Notice copies: attachment `entityType=society_notice`.
- Contacts (secretary, security, ...): `GET/POST /contacts`, `PATCH/DELETE /contacts/:id`.
- `GET /summary` - widgets `dues-pending` (number), `dues-pending-amount` (number, formatted INR string), `dues-list` (next 5).
- Receipt upload: core Attachments `entityType=society_due`, `entityId=<due id>`; removed when the due is deleted.

## Behaviour / events
- Each unpaid due gets a core Reminder 3 days before the due date (removed on pay, restored on unpay). When it fires and the due is still unpaid, `society.due {dueId,title,dueDate,amountPaise}` is published.

## Web UI
- Dues: "Add due" (one maintenance due: month, title, due date, amount, notes; or switch Type to special levy), "Generate dues" (monthly/quarterly series) and "Special levy" (same form, Type preset to levy). Notices and contacts forms have visible linked labels.

## NOT done
- No edit UI for dues/notices/contacts in the web page (API PATCH exists); no per-FY grouping/report; no partial payments (single paid amount); no tags.
- Society data is shared (no private flag). Reminders go to the user who created the due only.
- Browser-checked (Step 2) only for the new forms: add one maintenance due, labels on every dues/notices/contacts control. Paying and receipts are covered by API tests and e2e.

## Core requests
None.
