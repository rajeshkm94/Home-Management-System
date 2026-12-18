# assets module (Phase 1, item 6)

Tables: `assets_items`, `assets_services`. Money = integer paise. Dates = `YYYY-MM-DD`.

## Endpoints (`/api/v1/assets`)
- `GET /items?q&room&categoryId&status`, `GET/PATCH/DELETE /items/:id`, `POST /items`
- `POST /items/:id/dispose` (`status` sold|disposed, `disposalDate`, `amountPaise`, `notes`) - resale/disposal record; removes expiry reminders
- `GET/POST /items/:id/services`, `DELETE /services/:id` - service history
- `GET /summary` - widgets `expiring-warranties` (list, next 60 days, warranty + AMC) and `expiring-count` (number)
- Invoice upload: core Attachments with `entityType=asset`, `entityId=<id>` (service bills: `asset_service`). Deleted with the record.

## Behaviour
- Setting/changing `warrantyExpiry` / `amcExpiry` creates a core Reminder 30 days before (09:00 IST; fires within a minute if already inside the window); the old reminder is replaced. Disposal or clearing the date removes it. Daily job `assets.reminder-sync` re-creates missing reminders.
- `isPrivate`: visible only to the creating user and the user linked to `ownerPersonId` (admins do not bypass). Also applied to summary.
- `categoryId` points at core Categories (`kind=asset`).

## Web UI
- Add and Edit use one form: name, category (pick an existing `kind=asset` category or "+ New category…", created on save), room (free text with suggestions from existing rooms plus common rooms), owner (family member, or household), brand, model, serial, shop, purchase date, price, warranty/AMC expiry, notes, private.
- List filters: search, room, category, status (in use / sold / disposed / all). Service entries take a next-due date and can be deleted.
- Every control has a linked label (`components/ui/field.tsx`).

## Events
- Publishes `asset.created {assetId,name}`, `warranty.expiring {assetId,name,kind:'warranty'|'amc',expiryDate}` (when the reminder fires, via `reminder.due`).

## NOT done
- No tag UI.
- Service `nextDueDate` is stored but creates no reminder.
- Multi-user reminders: only the creating user gets the reminder.
- Browser-checked (Step 2): create with a new category, room and owner, then edit, in headless Chromium against a local API.

## Core requests
None.
