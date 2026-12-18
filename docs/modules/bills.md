# Module: bills (utility bills)

Electricity first; water, gas, internet, mobile, DTH and "other" use the same model (`billType`). Money is integer paise, dates are `YYYY-MM-DD`, FY is April-March (`core/fy`).

## Flow (scan -> OCR -> confirm)
1. `POST /api/v1/bills/scans` creates a scan draft (`awaiting_upload`).
2. Client uploads the image/PDF with the core Attachment API: `POST /attachments` with `entityType=bill_scan`, `entityId=<scanId>`.
3. The module hears `attachment.created`, marks the scan `queued`, emits `bill.uploaded {billId:null, scanId, attachmentId}` and enqueues pg-boss job `bills.ocr` (concurrency 1, so one file at a time, never on the request path).
4. The job runs the `OcrProvider` (`ocr.ts`), then `parseBillText` (`parse.ts`) and stores `parsed` on the scan (`done`). Client polls `GET /scans/:id`.
5. The user reviews the pre-filled form and confirms: `POST /items {scanId, ...}`. The file is re-linked to `entityType=bill` and a due-date reminder is created.
If tesseract is missing the scan ends `unavailable` and the UI falls back to manual entry. OCR errors end `failed` with a message. `POST /scans/:id/ocr` re-queues.

## Endpoints (`/api/v1/bills`)
| | |
|---|---|
| `GET /ocr/status` | `{provider, available}` |
| `POST /scans`, `GET /scans/:id`, `POST /scans/:id/ocr` | scan draft / result (visible only to its creator) |
| `GET /items?fy=2025-26&type=&status=&q=&limit=` | list (FY filter on `refDate = billDate ?? periodEnd ?? dueDate`) |
| `POST /items`, `GET/PATCH/DELETE /items/:id` | CRUD; delete also removes reminder and files |
| `POST /items/:id/pay` `{paidOn?, amountPaise?, paymentMethod?}`, `POST /items/:id/unpay` | paid/unpaid |
| `GET /stats?fy=&type=&provider=` | 12-month FY series (units, amountPaise, count), totals, avg per unit - feeds the recharts charts |
| `GET /summary` | dashboard widgets: `bills-unpaid-total`, `bills-unpaid-count`, `bills-due` (list) |

Private bills (`isPrivate`) are visible only to the creating user (also their attachments are set `private`). Writes need admin/adult.

## Provider short codes
`parse.ts` maps provider names (on the bill text or typed by hand) to one short code so history and trend charts group under one name:
`providerCode(text)` returns `{name, type}` or null, `normalizeProvider(name)` returns the code or the trimmed input.
Odisha discoms: `TPCODL` (TP Central Odisha / CESU), `TPWODL` (TP Western Odisha / WESCO), `TPNODL` (TP Northern Odisha / NESCO), `TPSODL` (TP Southern Odisha / SOUTHCO);
others: `TPDDL`, `Tata Power`, `OESCOM`, `BRPL`/`BYPL` (BSES Rajdhani/Yamuna), `AEML` (Adani Electricity), `MSEDCL` (Mahavitaran), `BESCOM`, `TNPDCL` (TNEB/TANGEDCO), `KSEB`,
`TGSPDCL` (TSSPDCL), `APSPDCL`, `APEPDCL`, `WBSEDCL`, `CESC`, `UPPCL`, `BEST`, `Torrent Power`, `IGL`, `MGL`, `Adani Total Gas`, `Airtel`, `Jio`, `Vi`, `BSNL`, `ACT Fibernet`, `DTH`.
Specific patterns are matched before generic ones (regional Odisha discoms before "Tata Power"); words merely containing a code do not match (word boundaries).

## Events
- Publishes `bill.uploaded {billId|null, scanId|null, attachmentId}` (scan upload, or a file attached directly to a bill), `bill.due {billId, provider, dueDate, amountPaise}` (relayed when the bill's core reminder fires), `bill.paid {billId, provider, amountPaise, paidOn}`.
- Listens to `attachment.created`, `reminder.due`.
- Note: `bill.uploaded` has optional fields in the typed map only because core's `test/core.test.ts` publishes a bare `{ id: 1 }` under that name and must still type-check.

## Reminders
One core reminder per unpaid bill (`entityType=bill`), 09:00 IST, `remindDaysBefore` (default 3) days before the due date, channels in_app + ntfy + email. Re-synced on edit, removed on pay/delete. If the lead time has already passed it fires in ~5 minutes; nothing is created once the due day is over.

## Tables
`bills_bills`, `bills_scans` (migration `migrations/0000_init.sql`).

## Core requests (not done by this module)
- **Dockerfile (apps/api/Dockerfile): install OCR binaries** in the runtime image: `apt-get install -y tesseract-ocr tesseract-ocr-eng poppler-utils` (Debian/Ubuntu; Alpine: `apk add tesseract-ocr tesseract-ocr-data-eng poppler-utils`). `tesseract` reads images; `pdftotext`/`pdftoppm` (poppler-utils) are used for PDFs (text-layer first, scanned PDFs rendered then OCR'd). Without them the feature degrades to manual entry. Add `tesseract-ocr-hin`/`-ori` and `lang` option later if bills in Hindi/Odia are needed.
- Web dashboard widget uses the module `widgets` entry (works today); the generic `/summary` JSON contract is also exposed.

## NOT done / not verified
- Real tesseract was not available on the dev machine: the CLI provider (spawn, PDF fallbacks) is untested against the real binary; tests use a `StaticOcrProvider` and a throwing provider. The regex parser is tested only on synthetic text modelled on TPCODL/Tata Power/OESCOM wording, not on real photographed bills, so expect to tune labels once real samples exist.
- No image pre-processing (deskew/threshold), English only, first 2 PDF pages only.
- Trend charts compare months of one bill type; multiple consumers of the same type are summed per month (filter by provider via `/stats?provider=`, not exposed in the UI yet).
- Web UI was type-checked and built but not exercised in a browser.
- `normalizeProvider` is applied to OCR results only. Applying it to hand-typed providers on `POST/PATCH /items` (bills `index.ts`) is left open (it was outside the Step 2 web worker's files).
- `bill.due` depends on the core reminder scheduler; there is no separate overdue sweep.
