# people module (family profiles)

Extends the core `people` row 1:1 with `people_profiles` (role, isChild, school, allergies, emergencyContact). Core fields (name, birthday, blood group, phone, email, photo, contacts, isPrivate) are read and written on the core `people` table by this module; core code is not edited. Kids are profiles with no login (`hasLogin` is derived from `users.person_id`).

## Endpoints (`/api/v1/people`)
- `GET /profiles`, `GET /profiles/:personId`: merged profile (adds `age`, `hasLogin`). Private profiles are visible to admins and the person's own user.
- `POST /profiles`: creates the core person and the profile. `PATCH /profiles/:personId`: partial update; omitted fields are untouched.
- `GET /summary`: widgets `family-members`, `kids`.
- Photo: upload through core `POST /attachments` (entityType `person`) and set `photoAttachmentId`.

## Events
Publishes `people.profile_saved { personId }`.

## Not done
- No delete endpoint (use core `DELETE /people/:id`, which cascades the profile).
- No linking of a person to a login user (core user admin).
- Birthdays and reminders are left to the events module. Photo upload is not covered by an automated test.

## Core requests
None. The module writes the core `people` table directly through Drizzle instead of calling `/people`; a service helper in core would be cleaner.
