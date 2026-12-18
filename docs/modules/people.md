# people module (family profiles)

Extends the core `people` row 1:1 with `people_profiles` (role, isChild, school, allergies, emergencyContact). Core fields (name, birthday, blood group, phone, email, photo, contacts, isPrivate) are read and written on the core `people` table by this module; core code is not edited. Kids are profiles with no login (`hasLogin` is derived from `users.person_id`).

## Endpoints (`/api/v1/people`)
- `GET /profiles`, `GET /profiles/:personId`: merged profile (adds `age`, `hasLogin`). Private profiles are visible to admins and the person's own user.
- `POST /profiles`: creates the core person and the profile. `PATCH /profiles/:personId`: partial update; omitted fields are untouched.
- `DELETE /profiles/:personId` (admin/adult, audited `people.profile_delete`): deletes the person and profile, their photo/attachments and their yearly birthday reminders. Records that pointed at the person (asset/bill/document owner, expense payer, event person) fall back to household via `ON DELETE SET NULL`. Refused with 409 while a login is linked to the person (unlink it under Settings > Users first).
- `GET /summary`: widgets `family-members`, `kids`.
- Photo: upload through core `POST /attachments` (entityType `person`) and set `photoAttachmentId`.

## Events
Publishes `people.profile_saved { personId }`, `people.profile_deleted { personId }`.

Web: Family page cards are buttons ("Edit <name>"); the edit form has Delete (disabled with an explanation when the person has a login).

## Not done
- Linking a person to a login is done in Settings > Users (core user admin).
- Birthdays and reminders are left to the events module. Photo upload is not covered by an automated test.

## Core requests
None. The module writes the core `people` table directly through Drizzle instead of calling `/people`; a service helper in core would be cleaner.
