# events module (Phase 1, item 7)

Tables: `events_items`, `events_birthday_reminders`. Dates `YYYY-MM-DD`, times `HH:MM` (IST).

## Endpoints (`/api/v1/events`)
- `GET /occurrences?from&to` - expanded calendar (events + birthdays), default today..+60d, max ~800 days. Each row has `years` (age for birthdays, years completed for yearly events).
- `GET/POST /items`, `GET/PATCH/DELETE /items/:id` - kinds: birthday, anniversary, appointment, festival, holiday, other; `yearly`, `endDate`, `startTime`, `remindDaysBefore`, `isPrivate`.
- `POST /seed-festivals` - add the India festival/holiday list (idempotent; also run at startup and by the nightly job).
- `GET /export.ics` - ICS of everything visible (yearly items get `RRULE:FREQ=YEARLY`, VALARM from `remindDaysBefore`).
- `GET /summary` - widgets `upcoming-events` (list, 30 days), `upcoming-birthdays` (list), `events-this-week` (number).

## Behaviour
- Birthdays are NOT copied: they are computed from core `people.birthday` (respecting `people.isPrivate`). Feb 29 shows on Feb 28 in non-leap years.
- `reminderId`: a core Reminder `remindDaysBefore` days ahead at 09:00 IST (yearly items get `FREQ=YEARLY`). Replaced on edit, removed on delete.
- Birthday reminders: on bus event `people.profile_saved` (and nightly `events.sync`, and `user.created`) every active user who may see the person gets one yearly reminder on the day. Cleared when the birthday is removed.
- `isPrivate`: visible only to creator and the user linked to `personId` (admins do not bypass).

## Events
- Publishes `event.created {eventId,title,kind,date}`, `event.due {eventId|null,personId|null,title,kind,date}` (when an event/birthday reminder fires, via `reminder.due`).
- Subscribes to `people.profile_saved`, `user.created`, `reminder.due`.

## NOT done
- Festival dates for lunar/moon-sighted festivals are hard-coded for 2026-2027 only and some are approximate (Eid, Muharram); regional holidays are not included. Extend `festivals.ts`.
- Web: no drag/drop, no week view; editing a yearly series edits the whole series. ICS is export only (no import/subscription URL).
- Reminders for one-off events go to the creating user only.
- Feb 29 yearly reminders use a plain yearly rule and skip non-leap years.
- Not browser-tested; verified by API tests and `npm run build` only.

## Core requests
None required. Optional: `DashboardPage` could render `GET /api/v1/dashboard` directly instead of per-module widgets.
