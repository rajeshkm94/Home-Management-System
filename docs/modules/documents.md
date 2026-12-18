# documents module (vault)

Metadata in `documents_docs`. Files are core Attachments (entityType `document`, entityId = document id), so downloads go only through the authenticated `GET /api/v1/attachments/:id/download`.

## Endpoints (`/api/v1/documents`)
- `GET /` filters: `q` (Postgres full text over title, number, notes, OCR text; plus title ILIKE), `categoryId`, `ownerPersonId`, `tagId`, `expiringInDays`, `limit`, `offset`.
- `GET /:id`, `POST /`, `PATCH /:id`, `DELETE /:id` (also removes files, tag links and the reminder).
- `GET /summary`: widgets `expiring` (list, next 60 days), `expired` (number), `total` (number).
- Categories: kind `document`, seeded at startup (Identity, Property, Vehicle, Insurance, Medical, Tax, Education, Bank & Finance, Warranty, Other). Tags: core `PUT /entities/document/:id/tags`.
- Upload flow: create the document, then `POST /attachments` with entityType `document`. Pass `visibility=private` for private documents.

## Visibility
`isPrivate` documents are visible only to their creator and the user linked to `ownerPersonId`. Admins do NOT see other people's private documents. Documents with `ownerPersonId = null` are shared by the family.

## Reminders and events
- Saving a document with `expiresOn` creates a core Reminder at `expiresOn - reminderDays` (09:00) for the saving user (channels in_app, ntfy, email). If that moment has passed, it fires within a minute. Editing the date replaces the reminder.
- Publishes `document.uploaded { documentId, attachmentId }` when an attachment is created for a document.
- Publishes `document.expiring { documentId, title, expiresOn }` when the document's reminder fires (`reminder.due`).
- Consumes `document.ocr_done { documentId, text }` and stores the text for search.
- Job `documents.reminder_sync` (daily 03:30) creates missing reminders for documents expiring within 90 days.

## Not done / not verified
- No OCR producer (Phase 3); only the consumer side is tested.
- The full-text query is not backed by a GIN index (fine for family volume).
- Attachments of a private document are guarded by the document itself (see Core requests), whatever `visibility` the client sends.
- Web UI checked by type-check and build only, not in a browser.
- `document.expiring` firing was tested only to the point of the reminder being created, not through a full `fireDueReminders` run.

## Core requests
- ~~Core Attachment visibility is chosen by the uploader.~~ Done: the module now registers `guardAttachments('document', ...)`, so a private document's files follow the document (other users, including Admins, get 404 on list/download/upload/delete). Covered by a test in `test/documents.test.ts`.
