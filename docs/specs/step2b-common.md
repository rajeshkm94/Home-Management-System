# Step 2b (Android app) - common brief for every worker (HomeHub)

Repo: F:\Playground\home-mgmt (git, branch main). Read FIRST: docs/GOAL.md (section 4 "Android app", 7, 8), README.md.
Platform: Windows 10, Git Bash + PowerShell. Flutter 3.41 at C:\flutter, Android SDK 36, Java 17. Local Node 20 (Docker uses Node 22).

## State (done by the coordinator, uncommitted in the working tree)
- API (apps/api), 106 vitest tests pass, lint clean:
  - migration drizzle/core/0001_mobile_app.sql: devices.prev_secret_hash/rotated_at + table idempotency_keys
  - refresh-token rotation grace window (60 s) in src/core/routes/auth.ts (a retry after a lost response is not treated as theft)
  - GET /api/v1/auth/client-config (ntfy url/topic, upload limit); env HOMEHUB_NTFY_PUBLIC_URL
  - src/core/idempotency.ts: POST + `Idempotency-Key` header -> first 2xx response stored 24 h and replayed (header `Idempotent-Replay: true`)
  - docs/openapi.json regenerated
- scripts/gen-dart-models.mjs -> apps/mobile/lib/api/models.g.dart (typed models + ApiPaths from docs/openapi.json; `--check` fails if stale)
- apps/mobile: Flutter app (package `homehub`, applicationId lan.homehub.homehub, minSdk 24). Riverpod 2, Dio, flutter_secure_storage,
  sqflite (cache + outbox; Drift was dropped: drift_dev does not resolve with this SDK), local_auth, ML Kit document scanner, image_picker,
  workmanager (15-min background outbox sync), connectivity_plus, url_launcher (ntfy:// subscribe link).
  lib/: api/{client,models.g}.dart, core/{session,outbox,local_db,background,security,format}.dart, app_state.dart, main.dart,
  features/{login,home,expenses,expense_form,scan,bills,lists_screens,settings}_screen.dart, widgets/common.dart.
  Android: MainActivity = FlutterFragmentActivity + MethodChannel lan.homehub/secure (FLAG_SECURE); network_security_config allows
  cleartext (LAN http fallback) and user CAs; release signing from android/key.properties (gitignored) else debug key.
  `flutter analyze` clean; `flutter test` 12/12 pass (test/core_test.dart, test/fakes.dart).
- The Docker stack is RUNNING at http://localhost (services db, api, proxy, backup) but its api image is the OLD code (no new migration/endpoints).
  Test admin: smoke@homehub.local / smoke-test-pass-123. Cookie writes need header `X-Requested-With: homehub`; bearer tokens do not.

## Rules
- Three workers run in parallel in this same folder. Edit ONLY the files your brief gives you. If you find a bug in a file you do not own,
  report it in worker_done (file:line, what, suggested fix) instead of editing it.
- Do NOT git commit, push, stash, checkout, reset or `git add -A`. The coordinator commits.
- Docker: building images in parallel crashed Docker Desktop on this machine. Only the worker whose brief says so builds images, one at a time.
- Only the Android-build worker runs Gradle / `flutter build` / `flutter run`. Others may run `flutter analyze` and `flutter test`.
- Evidence: report exactly what you ran and the result; honestly list what is not verified.
- Write user-facing docs in plain, short English.
