# HomeHub for Android

The family's phone app for HomeHub. It talks to the same server and API as the web app; there is no second backend.

What it does:
- **Scan first:** scan a bill, document or receipt with the camera (Google ML Kit document scanner: edge detection and crop) or pick a photo. Bills are read by the server (OCR); you check the amount and due date and save.
- **Expenses:** add an expense in a few taps, see the month's list and total.
- **Reminders, calendar, assets, documents, bills:** the key lists, cached on the phone so they open without a connection.
- **Works offline:** new expenses, documents and scans wait on the phone and are sent when the server can be reached.
- **Notifications** through the free ntfy app (no Google/Firebase).
- **Security:** optional fingerprint / screen-lock app lock, tokens in Android's keystore-backed storage, screenshots blocked on document screens, remote sign-out of a lost phone.

Needs Android 7.0 (API 24) or newer.

## Install on a phone

The app is not in the Play Store. You install the signed APK file directly ("sideload"):

1. Get `app-release.apk` (built with `make mobile-apk`, or from the `homehub-apk` artifact of an "Android app" workflow run on GitHub; start one by hand from the Actions tab if needed).
2. Copy it to the phone (USB, Google Drive, a chat with yourself) and tap it.
3. Android asks to allow **Install unknown apps** for the app you opened it from (Files, Chrome, Drive). Allow it, go back, tap **Install**.
4. You can turn that permission off again afterwards.

To update, install the newer APK the same way. Your data and sign-in stay. This only works if both APKs are signed with the **same key** (see [Release signing](#release-signing)).

## First sign-in

The phone reaches the server through **Tailscale**. Install the Tailscale app on the phone and sign in to the same tailnet as the server.

On the sign-in screen:
- **Server address:** the server's Tailscale name, e.g. `homehub.your-tailnet.ts.net` (the app adds `https://`), or a full `http://...` / `https://...` address.
- **Home Wi-Fi address (optional):** the server's LAN address, e.g. `http://192.168.1.10`. Used when the first address cannot be reached (Tailscale off, at home).
- **Email / password:** your HomeHub account.
- **Name of this phone:** shown in the device lists (web: Settings > My account; app: Settings > Signed-in devices), so you can tell phones apart and sign one out.

Both addresses can be changed later in **Settings > Server address**.

## Notifications (ntfy)

Reminders and alerts are delivered by [ntfy](https://ntfy.sh), not by Google.

On the server (`.env`):
- `HOMEHUB_NTFY_URL`: the ntfy server the API posts to (e.g. `https://ntfy.sh` or your own).
- `HOMEHUB_NTFY_PUBLIC_URL`: only if the address above is one phones cannot reach, e.g. a Docker-internal name like `http://ntfy`. Set it to the address phones use (e.g. the Tailscale name of your ntfy server).
- Each person sets their own topic on the web: **Settings > My account** (or the server's `HOMEHUB_NTFY_DEFAULT_TOPIC` is used). Pick a long, hard-to-guess topic name: on a public ntfy server anyone who knows it can read it.

On the phone:
1. Install the **ntfy** app (F-Droid or Play Store).
2. In HomeHub open **Settings**. The Push notifications entry shows your topic and server.
3. Tap **Subscribe in ntfy**. The ntfy app opens with the topic filled in; confirm.

If Settings says "Push notifications are off on the server", `HOMEHUB_NTFY_URL` is not set.

## App lock

**Settings > App lock** asks for your fingerprint, face or screen lock when HomeHub opens and when it comes back after more than a minute in the background. If the phone has no screen lock set up, the app does not lock you out.

## Lost or replaced phone

Sign it out from anywhere: on the web, **Settings > My account** (Devices; an admin can also do it under Settings > Users), or in the app on another phone, **Settings > Signed-in devices**. The lost phone's tokens stop working at once; anything still waiting in its offline queue is not sent.

## Offline queue

- New expenses, documents and scans are saved on the phone first, then sent in order.
- Sending happens when the app is open, and about every 15 minutes in the background (Android WorkManager) when there is a network, even if the app is closed.
- Every item carries an `Idempotency-Key`, so if the network drops after the server saved something, the retry does not save it twice.
- **Settings > Waiting to sync** lists what is not sent yet. **Send now** retries at once. An item the server rejected (bad data, record deleted on the web) waits there for you to fix or delete it. Server errors are retried with growing gaps (1, 2, 4 ... 60 minutes).
- If the phone was signed out (e.g. from the web), nothing more is sent: sign in again.
- Lists (reminders, events, assets, recent expenses) are cached and shown offline with the last-known data.

## Develop

Needs Flutter 3.41 (Dart 3.11), Java 17 and the Android SDK.

```bash
cd apps/mobile
flutter pub get
flutter analyze
flutter test                      # unit tests, no device needed
flutter run                       # on a connected phone or emulator (emulator reaches the host as http://10.0.2.2)
```
From the repo root: `make mobile-test` (analyze + test), `make mobile-apk` (release APK), `make dart-models`.

**API models are generated.** `lib/api/models.g.dart` (model classes + `ApiPaths`) comes from `docs/openapi.json`. After changing the API:
```bash
npm run openapi -w apps/api           # regenerate docs/openapi.json
node scripts/gen-dart-models.mjs      # regenerate lib/api/models.g.dart
```
Do not edit `models.g.dart` by hand. CI runs `node scripts/gen-dart-models.mjs --check` and fails if it is stale.
Endpoints the app uses are listed in `scripts/gen-dart-models.mjs`; generation fails if one disappears from the server.

## Release signing

Updates install over an existing app only when signed with the same key, so create the key once and keep it.

```bash
scripts/mobile-keystore.sh                          # keystore at ~/.homehub/homehub-upload.jks
scripts/mobile-keystore.sh /path/outside/repo/homehub-upload.jks
scripts/mobile-keystore.sh --help                   # options (key alias, --force)
```
Needs `keytool` (comes with JDK 17). It asks for a password, creates the keystore (outside the repo; it refuses a path inside it and never overwrites an existing keystore), and writes `android/key.properties` (not in git) pointing at it. Then `flutter build apk --release` (or `make mobile-apk`) signs with it. The APK is `build/app/outputs/flutter-apk/app-release.apk`.

- **Back up the keystore file and its passwords** (password manager plus a copy off the computer). If you lose them, you cannot publish an update: everyone must uninstall the app (losing what is waiting in its offline queue) and install a newly signed one.
- Never commit the keystore or `key.properties`.
- Without `key.properties` the release build is signed with the debug key. Fine for testing, not for the family phones.
- CI signs with the real key only if the repo secrets `ANDROID_KEYSTORE_BASE64` (`base64 -w0 homehub-upload.jks`), `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` (`upload` unless you changed it) are set; `ANDROID_KEY_PASSWORD` is only needed if the key's password differs from the keystore's.

## Known limits

- **Local database:** plain `sqflite` (cache + outbox). Drift was planned but `drift_dev` does not resolve with this Flutter SDK.
- **HTTPS with Caddy `tls internal`:** Caddy's own CA is not trusted by Android. Install Caddy's root certificate on the phone (Settings > Security > Encryption & credentials > Install a certificate > CA), or use Tailscale HTTPS (`tailscale serve`), which has a real certificate. Plain `http://` to the LAN address also works (allowed for the home Wi-Fi fallback).
- **minSdk 24** (Android 7.0). Older phones cannot install it.
- Android only for now; iOS could come from the same code later.
- No home-screen widgets or quick actions yet.
