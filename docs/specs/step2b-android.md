Task: Step 2b worker A - Android build, live stack, and on-device verification of the HomeHub Flutter app.
Read F:\Playground\home-mgmt\docs\specs\step2b-common.md first (state, rules).

You own: apps/mobile/android/** , apps/mobile/integration_test/** (new), apps/mobile/pubspec.yaml (only to add dev deps such as
integration_test), scripts/mobile-keystore.sh (new), and the Docker rebuild of the `api` image. Nothing else.

Do:
1. Rebuild and restart the api so the running stack has the new API: `docker compose build api` (alone; never in parallel with another
   build), then `docker compose up -d api`. Confirm: migration applied (api logs), `GET /api/v1/auth/client-config` returns 401 without auth
   and 200 with a bearer token from POST /api/v1/auth/token, and an Idempotency-Key replay works (same POST twice -> same id, header
   Idempotent-Replay). Delete any test records you create.
2. Build: `flutter build apk --debug` and `flutter build apk --release` in apps/mobile. Fix Android build problems in android/** only
   (Gradle, manifest, Kotlin, ProGuard/R8 keep rules for plugins such as ML Kit / workmanager if the release build or app start needs them).
   Report APK paths and sizes.
3. scripts/mobile-keystore.sh: creates an upload keystore with keytool (outside the repo by default, path as an argument) and writes
   apps/mobile/android/key.properties (gitignored). Do NOT create a real keystore for the user; test the script into a temp dir and delete
   the result, and make sure key.properties is not left behind.
4. Verify on an Android emulator if one exists or can be created with the installed SDK (`flutter emulators`, `avdmanager`, a system image
   already installed or downloadable with `sdkmanager`; ask the coordinator before downloading more than ~2 GB). The emulator reaches the
   host as http://10.0.2.2. Preferred: an integration test in apps/mobile/integration_test/ (flutter `integration_test` package) driving the
   real app against the live stack: sign in (server http://10.0.2.2), home dashboard loads, add an expense, see it in the Expenses list,
   Settings shows the device; then clean up the expense via the API. Also check by hand or by test: offline (wrong server) -> expense queued
   -> server fixed -> synced. Screenshots of key screens into apps/mobile/integration_test/screenshots/ are welcome (gitignore them if big).
   If no emulator can run (e.g. no hardware acceleration), say exactly why and verify as much as possible another way.
5. Report bugs found in apps/mobile/lib/** to the coordinator in worker_done (file:line, symptom, suggested fix); do not edit lib/.

Deliverable: worker_done with: what was rebuilt and how it was checked, build results (APK paths/sizes), emulator/integration results with
the exact commands, the list of files you changed, and open problems.
