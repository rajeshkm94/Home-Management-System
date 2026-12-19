# Goal: Self-hosted Home Management App ("HomeHub")

## 1. Goal

Build a private, self-hosted web app that runs on my local home server in Docker. It is the single place for my family's documents, money, health, events, utilities and assets. It must work offline on the home network, keep all data on my own disk, and be ready to grow into home automation later without a rewrite.

**Done when:** one `docker compose up -d` starts the whole app, every family member can log in from phone or laptop on the home Wi-Fi, all Phase 1 features below work, and a nightly backup plus a tested restore exists.

## 2. Principles

- **Local first, private by default.** No cloud dependency, no telemetry. Remote access is optional (VPN or tunnel).
- **Modular monolith.** One backend, one database, features as separate modules that plug in. Adding automation later means adding a module, not restructuring.
- **Mobile first.** Installable PWA, because most use will be a phone: snap a bill, tick a reminder.
- **Boring, long-lived tech.** Choices that will still be maintained in 10 years and that fit the home-automation ecosystem.
- **Data is portable.** Standard Postgres, plain files on disk, full export to CSV/JSON/ZIP.

## 3. Tech stack (and why)

| Layer | Choice | Reason |
|---|---|---|
| Backend | **Node 22 + TypeScript + Fastify** | Fast, typed (Zod) and schema-first: the OpenAPI spec is generated from route schemas and drives the Flutter typed client. MQTT and Home Assistant have mature Node clients. |
| ORM / migrations | Drizzle ORM + drizzle-kit (versioned SQL migrations) | Safe schema changes over many years. |
| Database | **PostgreSQL 16** | Reliable, JSON columns for flexible data, later able to store sensor time-series (add TimescaleDB if needed). |
| Frontend | **React + TypeScript + Vite**, installable **PWA** | Large ecosystem; one UI for phone and desktop; camera upload works from the browser. |
| UI kit | Tailwind CSS + shadcn/ui | Fast, consistent, accessible. |
| **Android app** | **Flutter (Dart)**, Riverpod, Dio, Drift (SQLite) | Native-feel Android app using the same REST API. Typed client generated from the FastAPI OpenAPI spec so the app and server never drift apart. |
| Mobile specifics | `camera` / ML Kit document scanner, `flutter_secure_storage`, `local_auth` (fingerprint), `workmanager` (background sync), `flutter_local_notifications` | Bill and invoice scanning, safe token storage, biometric lock, offline queue. |
| Background jobs | **pg-boss** (Postgres-backed queue, no Redis) | Reminders, OCR, backups, scheduled notifications. |
| Files | Local volume behind a storage interface (S3-compatible MinIO can replace it later) | Invoices, bills, documents. |
| OCR / search | Tesseract OCR, Postgres full-text search | Read bill amounts and dates, search inside scanned documents. |
| Realtime | WebSocket / SSE | Live dashboard updates (needed later for device states). |
| Automation bridge (Phase 4) | **MQTT (Mosquitto)** + optional **Home Assistant** API | De-facto standard for smart-home devices. |
| Reverse proxy / TLS | **Caddy** | Automatic local HTTPS, one config file. |
| Notifications | Email (SMTP), Telegram bot, ntfy, web push | Pluggable "notifier" interface. |
| Auth | Local accounts, roles (Admin / Adult / Child / Guest), optional passkeys | Per-person privacy for health and documents. |
| Backups | Nightly `pg_dump` + file sync with **restic** to an external disk or NAS | Tested restore is part of "done". |

Docker services (small-server profile, see section 8): `proxy` (Caddy, also serves the static React build), `api` (Fastify with in-process pg-boss scheduler and OCR), `db` (Postgres). Later: `mosquitto`, `homeassistant` bridge. Data lives in named volumes under one folder so the server is easy to back up.

## 4. Architecture

- `apps/api/modules/<feature>/` each with models, routes, services, jobs, and a `register()` that the core loads at startup.
- **Event bus** inside the backend (e.g. `bill.uploaded`, `reminder.due`, `device.state_changed`) so modules talk without importing each other. Automation rules in Phase 4 simply listen to these events.
- **Generic building blocks** reused everywhere: Person, Attachment (any file linked to any record), Reminder, Tag, Category, Notification, AuditLog.
- API-first: the web app uses the same public REST API (`/api/v1`) that scripts and automations will use. API tokens per user.
- Versioned migrations only; no manual DB edits.

### Android app (Flutter)
- **Same API, no second backend.** The server adds token login (short-lived access token plus refresh token, revocable per device) alongside the web cookie login.
- **Scan-first:** open camera or document scanner, crop, upload as a bill, invoice, receipt or document. This is the main reason for the native app.
- **Offline-friendly:** key lists (reminders, events, assets, recent expenses) are cached in local SQLite. New expenses and uploads made offline are queued and synced when the phone reaches the server.
- **Reaching the server:** through Tailscale on the phone. The server address is set once in the app settings (the Tailscale name, with a LAN fallback address).
- **Notifications without Google servers:** reminders arrive through ntfy (its Android app, or the in-app UnifiedPush connection). FCM is not needed. Firebase can be added later only if you want it.
- **Security:** biometric app lock, tokens in the Android keystore, screenshots blocked on health and document screens, remote sign-out of a lost phone.
- **Home screen widgets and quick actions (later):** "add expense", "scan bill", today's reminders.
- **Distribution:** signed APK installed directly (sideload) or a private Google Play internal-test track. No public store listing needed.
- iOS can come from the same Flutter code later if needed.

## 5. Features

### Phase 1: MVP (core records)
1. **Family and people:** profiles for each member, role, photo, birthday, blood group, contacts.
2. **Documents vault:** upload PDF/images (Aadhaar, PAN, passport, insurance, property papers, warranties), categories, tags, expiry dates with alerts, full-text search, per-person or shared visibility.
3. **Expenses:** add by category, payer, payment method; monthly budget vs actual; recurring expenses; receipt photo; charts; CSV import from bank statements.
4. **Utility bills (electricity first):** upload bill image, OCR to pre-fill units, amount, due date; units and cost trend charts; paid/unpaid status; due-date reminders. Same module reused for water, gas, internet, mobile, DTH.
5. **Society maintenance:** monthly or quarterly dues, paid/unpaid, receipts, special levies, notices from the society, contact list (secretary, security).
6. **Assets inventory:** item, category, room, purchase date, price, shop, serial number, **invoice upload**, **warranty/AMC expiry alerts**, service history, resale or disposal record.
7. **Calendar and events:** family calendar, birthdays, anniversaries (auto-reminders, age or years count), appointments, festivals, holidays.
8. **Reminders and notifications:** one reminder engine for all modules (one-time and recurring), through push, Telegram or email, with snooze and done.
9. **Dashboard:** this month's spend, bills due, upcoming birthdays/events, expiring warranties and documents, open tasks.

### Phase 2: Family wellbeing and daily life
10. **Health tracking:** height, weight, BMI and growth charts (children vs percentile), blood pressure, sugar, notes; medical reports upload; vaccination schedule; doctor visits and prescriptions; medicine reminders; insurance and claims.
11. **Tasks and chores:** shared to-do lists, chores with owner and recurrence, shopping/grocery list that syncs on all phones.
12. **Vehicles:** insurance, PUC, service due dates and odometer, fuel log, FASTag/challan notes.
13. **Insurance and finance tracker:** policies, premiums and due dates, loans/EMIs, FDs and SIPs maturity, tax-document folder per financial year.
14. **Home maintenance log:** plumbing, AC service, water tank cleaning, pest control, with the vendor, cost and next-due date.
15. **Contacts and vendors:** maid, plumber, electrician, doctor, with rating and notes.
16. **Subscriptions tracker:** OTT, apps, domain, renewals and cost summary.
17. **Domestic help:** attendance and salary tracking, leave count.

### Phase 3: Intelligence and polish
18. **Smart OCR and parsing:** auto-detect bill type, vendor, amount and due date from a photo; suggest the category and asset when you upload an invoice.
19. **Global search** across every record and every scanned document.
20. **Insights:** unusual electricity spike alert, yearly expense report, cost of owning an asset, "what is due this week" digest on WhatsApp/Telegram/email.
21. **Optional local AI assistant** (runs fully local, e.g. Ollama) to answer "when does the fridge warranty end?" or "how much did we spend on electricity last summer?"
22. **Emergency sheet:** one printable or offline page with key contacts, blood groups, insurance numbers, important document locations.
23. **Import/export and backups UI**, audit log, activity feed, multi-language (English, Hindi, Odia), dark mode, accessibility.

### Phase 4: Home automation (future)
24. **Device registry:** rooms and devices tied to the existing Assets module (a smart bulb is also an asset with a warranty).
25. **MQTT / Home Assistant integration:** read states, send commands, show a live dashboard.
26. **Energy monitoring:** smart-meter or plug data compared with the electricity bill; appliance-wise consumption.
27. **Automation rules** on the event bus (e.g. "bill due in 2 days → send alert", "water tank low → notify", "all family away → switch off lights").
28. **Sensors history:** temperature, humidity, power time-series; cameras and door sensors via Home Assistant, not rebuilt.
29. **Presence and voice:** presence from phone Wi-Fi, voice via Home Assistant.

## 6. Non-functional requirements

- **Security:** HTTPS on the LAN, hashed passwords, per-record visibility (e.g. health data private to adults), file access only through authenticated endpoints, API tokens revocable, no ports exposed to the internet by default.
- **Reliability:** healthchecks and `restart: unless-stopped`, nightly backup, monthly restore test, migrations run automatically on upgrade.
- **Performance:** runs well on a small box (4 GB RAM, 2 cores, Raspberry Pi 5 or mini PC); images built for both amd64 and arm64.
- **Maintainability:** typed code, linting, unit and API tests, one end-to-end test of each key flow (Playwright). (GitHub Actions CI was removed on 2026-12-19 at the owner's request; the checks are run by hand, see README "Develop".)
- **Upgradability:** semantic versions, changelog, one-command upgrade (`docker compose pull && up -d`).
- **Observability:** structured logs, simple `/health` page, disk-space and backup-failure alerts.

## 7. Delivery plan

| Step | Output |
|---|---|
| 0. Foundations | Repo, Docker Compose, Caddy HTTPS, auth, Person/Attachment/Reminder core, CI |
| 1. Phase 1 modules | Items 1-9, in the order: documents, expenses, bills, assets, events, society, dashboard |
| 2. Hardening | Backup and restore, roles and permissions, PWA install, test pass |
| 2b. Android app | Flutter app: login, scan and upload, expenses, reminders, events, assets, offline queue, ntfy notifications, signed APK |
| 3. Phase 2 | Health, tasks, vehicles, insurance and the rest |
| 4. Phase 3 | OCR parsing, insights, search, local AI |
| 5. Phase 4 | MQTT / Home Assistant integration, automation rules |

## 8. Decisions (answered 2026-11-17) and what they change

| # | Decision | Effect on the plan |
|---|---|---|
| 1 | **2 users** | Two accounts (both Admin). Roles stay in the data model but the UI keeps them minimal. Health data can be marked private per person. Kids are profiles only, with no login. |
| 2 | **Dual-core, 4 GB RAM, 4 TB disk** | Small-server profile (below). 4 TB holds documents and backups; keep backups on a separate folder or partition. |
| 3 | **Free WhatsApp, email, push** | Push (ntfy or web push) and email (SMTP) are the reliable channels. WhatsApp is optional through a self-hosted gateway (e.g. WAHA). Those gateways are unofficial and the number can be banned, so use a spare number and never make WhatsApp the only channel for important reminders. |
| 4 | **English, ₹ INR** | No multi-language in v1. Currency fixed to INR with Indian number grouping (lakh/crore) and an April-March financial year. |
| 5 | **Tailscale** | No public ports. Access only through the Tailscale network. Use Tailscale HTTPS (`tailscale serve`) for the PWA, with Caddy for LAN HTTPS. |
| 6 | **No home automation now** | Phase 4 stays as a future module. Keep the event bus and the API-token design now, but build no MQTT or Home Assistant service yet. |
| 7 | **Flutter Android app** (added 2026-11-17) | Token auth and a device list added to the API in Step 0. Push goes through ntfy. The web PWA stays for the laptop. |

### Small-server profile (applies because of 4 GB RAM)
- **Drop Redis and the separate worker.** Scheduled jobs and OCR run inside the `api` container with pg-boss (Postgres-backed). Services are `proxy`, `api`, `db` only (about 600-900 MB total).
- **OCR runs one file at a time** in a background thread and never blocks the API.
- **Postgres tuned small** (`shared_buffers` ~256 MB, few connections).
- **Local AI assistant (item 21) is removed.** A 4 GB machine cannot run it. Revisit only if the hardware changes.
- **MinIO and TimescaleDB are skipped.** Files stay on the local volume; add them later only if needed.
- **Backups:** nightly `pg_dump` plus restic on the files, kept on a different folder or partition from the live data, with a retention of 7 daily, 4 weekly, 12 monthly.
- Images are built for the server's CPU architecture (amd64 or arm64); confirm with `uname -m`.

## 9. Open items
0. Android version and phone model of the two users (sets the minimum Android version), and whether sideloading an APK is fine.
   *Until answered, the app (Step 2b) assumes:* Android 7.0 or newer (minSdk 24) and sideloading a signed APK (no Play Store).
1. Output of `uname -m` on the server (amd64 or arm64) and the OS (Ubuntu/Debian?).
   *Until answered:* images are built for amd64 and arm64 on release tags, so either works.
2. ~~Which free push service~~ **Decided (Step 2b): ntfy.** The server posts to `HOMEHUB_NTFY_URL` (self-hosted or ntfy.sh);
   phones use the ntfy app and subscribe from the HomeHub app's Settings. No Firebase. Browser web push is not built.
3. Names and roles of the two users, and which data is private to each.
   *Until answered:* both accounts are admins; documents can be marked private (only the owner sees them).
