# Changelog

All notable changes to HomeHub are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Steps refer to the delivery plan in [`docs/GOAL.md`](docs/GOAL.md) (section 7).

## [Unreleased] - Step 2b: Android app

### Added
- Android app (Flutter, `apps/mobile`, Android 7.0+): sign-in with the Tailscale name and a home Wi-Fi fallback address; home
  dashboard; scan bills, documents and receipts (ML Kit document scanner or a photo); expenses; reminders; calendar; assets;
  documents; bills. Lists are cached for offline use; new expenses, documents and scans go to an offline queue that syncs when the
  server is reachable (also in the background every ~15 minutes). Settings: server address, ntfy subscribe link, app lock
  (fingerprint / screen lock), signed-in devices with remote sign-out, sign out. Screenshots blocked on document screens.
  See [`apps/mobile/README.md`](apps/mobile/README.md).
- API: `Idempotency-Key` header on POSTs. The first successful response is kept per user for 24 h and replayed with
  `Idempotent-Replay: true`; the same key on a different request is refused (409). New table `idempotency_keys`.
- API: `GET /api/v1/auth/client-config` (signed-in only): ntfy server and topic for push, upload limit, token lifetime, server time.
- `HOMEHUB_NTFY_PUBLIC_URL`: the ntfy address phones subscribe to when `HOMEHUB_NTFY_URL` is an internal address.
- `scripts/gen-dart-models.mjs`: generates the app's typed API models from `docs/openapi.json`; `--check` fails when stale.
- CI: Android workflow `mobile.yml` (models check, `flutter analyze`, `flutter test`, release APK as an artifact, signed when the
  keystore secrets are set). It runs only when `apps/mobile/`, `docs/openapi.json` or the model generator change, on `v*` tags,
  or by hand. Plus a check that `docs/openapi.json` matches the API.
- Smoke test: token login, client-config, refresh rotation with the grace retry and theft detection, idempotent POST replay.
- Makefile: `smoke`, `mobile-test`, `mobile-apk`, `dart-models`.

### Changed
- Refresh tokens: the token just replaced may be presented again within 60 s (a retry after a response lost on a mobile network)
  and gets a new token instead of revoking the device. Any other reuse of an old token still revokes the device.
  New columns `devices.prev_secret_hash` and `devices.rotated_at` (migration `0001_mobile_app`).

## Step 2 - Hardening (2026-12-19)
Backup sidecar (restic + pg_dump, nightly, monthly restore-test), backup and disk-space alerts, Playwright e2e suite and CI e2e job,
installable PWA, user admin and My account pages, India-time date fixes, and more API smoke checks.

## Step 0 and Step 1 - Foundations and Phase 1 modules (2026-12-18)
Docker Compose small-server stack (Caddy, Fastify API, Postgres, pg-boss), cookie and device-token auth, core building blocks
(people, attachments, reminders, tags, categories, notifiers, audit log), the Phase 1 modules (documents, expenses, bills with OCR,
assets, society, events, dashboard) and CI.
