Task: Step 2b worker B - review and harden the HomeHub Flutter app code (apps/mobile/lib, apps/mobile/test).
Read F:\Playground\home-mgmt\docs\specs\step2b-common.md first (state, rules).

You own: apps/mobile/lib/** EXCEPT lib/api/models.g.dart (generated; change scripts/gen-dart-models.mjs instead - you own that too),
and apps/mobile/test/**. Nothing else. Do not run Gradle / flutter build / flutter run (another worker does).

Do:
1. Review every file in apps/mobile/lib for real bugs: logic errors, wrong API usage against docs/openapi.json (paths, query params,
   field names, enum values), null handling, async misuse (setState after dispose, unawaited futures that matter, BuildContext across
   async gaps), Riverpod misuse (providers that never refresh, rebuild loops), offline/outbox correctness, token refresh races with the
   background isolate (lib/core/background.dart + session.dart TokenManager), security (secrets in logs, FLAG_SECURE on document screens),
   and UX gaps that break a flow (e.g. a screen that cannot recover from an error). Check the API server code in apps/api/src when the
   contract is unclear, but do not edit it; report server bugs instead.
2. Fix what you find. Keep the existing structure and style; no new packages unless essential (say why).
3. Tests: extend test/ with unit/widget tests for what you fix and for untested logic (e.g. format.dart dates in IST, Outbox.discard,
   SessionController login/logout via fakes, cached() offline fallback, the LoginScreen validation as a widget test). Use the existing
   test/fakes.dart harness (fake Dio adapter, in-memory sqflite via sqflite_common_ffi, FlutterSecureStorage mock).
4. Run `flutter analyze` (must be clean) and `flutter test` (all pass) in apps/mobile, and `node scripts/gen-dart-models.mjs --check`.

Deliverable: worker_done with: each bug found (file:line, impact, fix or "reported, not fixed" with reason), tests added,
final analyze/test output summary, and the list of files you changed.
