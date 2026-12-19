Task: Step 2b worker C - CI, smoke test and documentation for the Android app and the new API features.
Read F:\Playground\home-mgmt\docs\specs\step2b-common.md first (state, rules).

You own: .github/workflows/ci.yml, scripts/smoke.mjs, README.md, apps/mobile/README.md (replace the Flutter template text),
docs/GOAL.md (only section 9 "Open items" and short status notes; do not rewrite decisions), .env.example, Makefile, CHANGELOG.md (new).
Nothing else. Do not build Docker images and do not run Gradle / flutter build (another worker rebuilds the api image and builds APKs).

Do:
1. CI (.github/workflows/ci.yml): read the existing jobs first. Add a `mobile` job on ubuntu: set up Java 17 + Flutter (pin 3.41.x,
   e.g. subosito/flutter-action), `node scripts/gen-dart-models.mjs --check` (needs Node; fails when models.g.dart is stale vs
   docs/openapi.json), `flutter pub get`, `flutter analyze`, `flutter test`, `flutter build apk --release` (unsigned/debug-key signed is
   fine in CI; signing secrets optional: if repo secrets ANDROID_KEYSTORE_BASE64 etc. exist, write key.properties, otherwise skip), upload
   the APK as an artifact. Also make sure the API job still checks docs/openapi.json is up to date if such a check exists (read it).
   Validate the YAML (e.g. `npx --yes yaml-lint` or a node one-liner with the `yaml` package) - you cannot run GitHub Actions here.
2. scripts/smoke.mjs: add checks for the new API: POST /api/v1/auth/token -> bearer works; GET /api/v1/auth/client-config (401 anonymous,
   200 with token, shape); refresh rotation + grace retry (same old refresh token twice within 60 s -> both 200, the second gives a new
   token; then the token from the first response -> 401 and the device is revoked); Idempotency-Key replay on POST /api/v1/expenses/
   (same id, header Idempotent-Replay: true, only one row). Clean up everything you create (expenses, devices: revoke them).
   The running stack is rebuilt with the new api by another worker; before running, wait until GET /api/v1/auth/client-config stops
   returning 404 (check every 30 s, up to 30 minutes), then run `npm run smoke` (or node scripts/smoke.mjs with the env/flags it expects)
   and report the result. Rate limit: refresh/login are limited to 10/min per IP.
3. Docs:
   - apps/mobile/README.md: what the app does; install on a phone (sideload the signed APK, "install unknown apps"); first sign-in
     (Tailscale name + home Wi-Fi fallback address); notifications via the ntfy app (Settings > Subscribe in ntfy; server needs
     HOMEHUB_NTFY_URL and, if that is a Docker-internal name, HOMEHUB_NTFY_PUBLIC_URL); app lock; lost phone = Settings > Devices on
     the web; offline queue behaviour; develop (flutter pub get/analyze/test, regenerate models with node scripts/gen-dart-models.mjs
     after `npm run openapi -w apps/api`); release signing (scripts/mobile-keystore.sh, android/key.properties, keep the keystore and
     passwords safe - losing them means users must uninstall to update); known limits (Drift replaced by sqflite; HTTPS with Caddy
     "tls internal" needs the CA installed on the phone; minSdk 24).
   - README.md: short Android app section linking apps/mobile/README.md; mention Idempotency-Key and refresh grace in Security notes;
     layout line for apps/mobile and scripts/gen-dart-models.mjs.
   - .env.example: HOMEHUB_NTFY_PUBLIC_URL with a comment.
   - CHANGELOG.md: start one (Keep a Changelog style) with an Unreleased section for Step 2b plus one-line summaries of Step 0/1/2 from git log.
   - docs/GOAL.md section 9: mark item 2 (push service) as decided = ntfy; leave items 0, 1, 3 open but note what the app assumes (minSdk 24, sideload).
   - Makefile: targets `mobile-test` (analyze + test), `mobile-apk` (release build), `dart-models` (regenerate) if they fit its style.

Deliverable: worker_done with: CI changes and how the YAML was validated, smoke results (exact command and output summary), docs
changed, the list of files you changed, and anything not verified.
