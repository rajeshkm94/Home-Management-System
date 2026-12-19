// End-to-end test of the real app against a running HomeHub server.
//
// Needs: an Android emulator (or phone) and the Docker stack. On the emulator the host is http://10.0.2.2.
//
//   cd apps/mobile
//   flutter test integration_test/app_test.dart -d emulator-5554
//
// With screenshots saved to integration_test/screenshots/:
//
//   flutter drive --driver=integration_test/driver.dart --target=integration_test/app_test.dart -d emulator-5554
//
// Other server or account: --dart-define=HOMEHUB_SERVER=http://192.168.1.10 --dart-define=HOMEHUB_EMAIL=...
// --dart-define=HOMEHUB_PASSWORD=...  The account needs the admin or member role (it adds expenses).
//
// The test wipes the app's data on the device first, and removes what it created on the server at the end
// (its expenses and its device entries), also when it fails.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import 'package:homehub/main.dart' as app;

const server = String.fromEnvironment('HOMEHUB_SERVER', defaultValue: 'http://10.0.2.2');
const email = String.fromEnvironment('HOMEHUB_EMAIL', defaultValue: 'smoke@homehub.local');
const password = String.fromEnvironment('HOMEHUB_PASSWORD', defaultValue: 'smoke-test-pass-123');

/// An address on the same host where nothing listens: requests fail at once, like a phone that is offline.
const unreachable = 'http://10.0.2.2:9';

final runId = DateTime.now().millisecondsSinceEpoch.toString();
final tag = 'IT $runId';
final deviceName = 'Integration test $runId';

late final IntegrationTestWidgetsFlutterBinding binding;
bool _surfaceConverted = false;

void main() {
  binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('sign in, dashboard, add expense, devices, offline queue, sign out', (tester) async {
    await _wipeAppData();
    addTearDown(_cleanUpServer);
    try {
      await _flow(tester);
    } catch (_) {
      await _dumpScreen(tester);
      rethrow;
    }
  }, timeout: const Timeout(Duration(minutes: 20)));
}

Future<void> _flow(WidgetTester tester) async {
  app.main();
  await pumpUntil(tester, find.text('Sign in to your home server'));

  // ---- sign in ----
  await tester.enterText(field('Server address'), server);
  await tester.enterText(field('Email'), email);
  await tester.enterText(field('Password'), password);
  await tester.enterText(field('Name of this phone'), deviceName);
  await shot(tester, '01-login');
  await tapVisible(tester, find.widgetWithText(FilledButton, 'Sign in'));

  // ---- home dashboard ----
  await pumpUntil(tester, find.textContaining('Namaste'));
  await pumpUntil(tester, find.text('Add expense').hitTestable());
  expect(find.byIcon(Icons.cloud_off), findsNothing, reason: 'dashboard must come from the server, not an error or offline copy');
  await shot(tester, '02-home');

  // ---- add an expense (online) ----
  await tapNav(tester, 'Expenses');
  await pumpUntil(tester, find.text('Spent this month').hitTestable());
  final online = '$tag online';
  await addExpense(tester, online, '123.45');
  await pumpUntil(tester, find.text('Expense saved'));
  await pumpUntil(tester, find.text(online).hitTestable());
  expect(await serverExpenses(), contains(online));
  await shot(tester, '03-expenses');

  // ---- Settings shows this device ----
  await openSettings(tester);
  await pumpUntil(tester, find.text(server));
  await tapVisible(tester, find.text('Signed-in devices'));
  await pumpUntil(tester, find.text('$deviceName (this one)'));
  await shot(tester, '04-devices');
  await goBack(tester); // devices -> settings

  // ---- offline: wrong server address -> the expense waits in the outbox ----
  await setServer(tester, unreachable);
  await pumpUntil(tester, find.text(unreachable));
  await goBack(tester); // settings -> More tab
  await tapNav(tester, 'Expenses');
  final offline = '$tag offline';
  await addExpense(tester, offline, '67');
  await pumpUntil(tester, find.text('Saved on the phone. It will be sent when the server is reachable.'));
  await pumpUntil(tester, find.text('Waiting to sync').hitTestable());
  expect(find.text(offline).hitTestable(), findsOneWidget);
  expect(await serverExpenses(), isNot(contains(offline)), reason: 'must not reach the server while it is unreachable');
  await shot(tester, '05-queued');

  // ---- server fixed -> the waiting change is sent at once (no need to press Send now) ----
  await openSettings(tester);
  await pumpUntil(tester, find.text('1 change(s) waiting to sync'));
  await setServer(tester, server);
  await pumpUntil(tester, find.text(server));
  await pumpUntil(tester, find.text('Everything is synced'));
  expect(await serverExpenses(), contains(offline));
  await goBack(tester); // settings -> More tab
  await tapNav(tester, 'Expenses');
  await pumpUntil(tester, find.text(offline).hitTestable());
  expect(find.text('Waiting to sync').hitTestable(), findsNothing);
  await shot(tester, '06-synced');

  // ---- sign out: the device entry is revoked on the server ----
  await openSettings(tester);
  await tapVisible(tester, find.text('Sign out of this phone'));
  await pumpUntil(tester, find.widgetWithText(FilledButton, 'Sign out'));
  await tester.tap(find.widgetWithText(FilledButton, 'Sign out'));
  final loginShown = await appears(tester, find.text('Sign in to your home server'), const Duration(seconds: 20));
  expect(await serverDevices(), isNot(contains(deviceName)), reason: 'signing out must revoke the device on the server');
  if (!loginShown) {
    await shot(tester, '07-after-sign-out');
    fail('After "Sign out" the login screen is not shown: the Settings screen stays on top of it.');
  }
  await shot(tester, '07-signed-out');
}

/// Like [pumpUntil], but returns false instead of failing.
Future<bool> appears(WidgetTester tester, Finder finder, Duration timeout) async {
  try {
    await pumpUntil(tester, finder, timeout: timeout);
    return true;
  } on TestFailure {
    return false;
  }
}

/// On failure: a screenshot and the texts on screen, to see where the app was.
Future<void> _dumpScreen(WidgetTester tester) async {
  await shot(tester, 'zz-failure');
  final texts = find.byType(Text).hitTestable().evaluate().map((e) => (e.widget as Text).data).whereType<String>().toList();
  debugPrint('Texts on screen at failure: ${texts.join(' | ')}');
}

// ---------------- helpers: UI ----------------

Finder field(String label) => find.widgetWithText(TextFormField, label);

/// Pumps frames until [finder] matches (the app shows spinners, so pumpAndSettle would never return).
Future<void> pumpUntil(WidgetTester tester, Finder finder, {Duration timeout = const Duration(seconds: 90)}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 100));
    if (finder.evaluate().isNotEmpty) return;
  }
  throw TestFailure('Timed out after ${timeout.inSeconds}s waiting for $finder');
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

/// The page's main vertical list (lists build their rows lazily, so rows far down do not exist until scrolled to).
Finder mainScrollable() => find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable().first;

Future<void> tapVisible(WidgetTester tester, Finder f) async {
  // A focused text field scrolls itself back into view on every frame (caret on screen): unfocus first,
  // or a button further down is scrolled away again and disposed before the tap.
  FocusManager.instance.primaryFocus?.unfocus();
  await settle(tester);
  if (f.evaluate().isEmpty) await tester.scrollUntilVisible(f, 300, scrollable: mainScrollable());
  await tester.ensureVisible(f.first);
  await settle(tester);
  if (f.evaluate().isEmpty) throw TestFailure('$f was visible, then disappeared before the tap');
  await tester.tap(f.first);
  await settle(tester);
}

Future<void> tapNav(WidgetTester tester, String label) async {
  await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(label)));
  await settle(tester);
}

Future<void> goBack(WidgetTester tester) async {
  await tester.pageBack();
  await settle(tester);
}

Future<void> openSettings(WidgetTester tester) async {
  await tapNav(tester, 'More');
  await tapVisible(tester, find.text('Settings').hitTestable());
  await pumpUntil(tester, find.text('Signed-in devices'));
}

/// Settings screen: change the main server address (no Wi-Fi fallback).
Future<void> setServer(WidgetTester tester, String url) async {
  await tapVisible(tester, find.byIcon(Icons.dns_outlined));
  await pumpUntil(tester, find.text('Server address'));
  await tester.enterText(find.widgetWithText(TextField, 'Tailscale / main address'), url);
  await tester.enterText(find.widgetWithText(TextField, 'Home Wi-Fi address (optional)'), '');
  await tester.tap(find.widgetWithText(FilledButton, 'Save'));
  await settle(tester);
}

/// From the Expenses tab: open the form, fill amount + description, save.
Future<void> addExpense(WidgetTester tester, String description, String amount) async {
  await tester.tap(find.widgetWithText(FloatingActionButton, 'Expense').hitTestable());
  await pumpUntil(tester, find.widgetWithText(AppBar, 'Add expense'));
  await tester.enterText(field('Amount (₹)'), amount);
  await tester.enterText(field('What for'), description);
  await tapVisible(tester, find.widgetWithText(FilledButton, 'Save expense'));
}

/// Screenshots are kept only under `flutter drive` with integration_test/driver.dart; elsewhere they are skipped.
Future<void> shot(WidgetTester tester, String name) async {
  try {
    if (!_surfaceConverted) {
      await binding.convertFlutterSurfaceToImage();
      _surfaceConverted = true;
    }
    await tester.pump();
    await binding.takeScreenshot(name).timeout(const Duration(seconds: 10));
  } catch (e) {
    debugPrint('screenshot $name skipped: $e');
  }
}

// ---------------- helpers: device data and server ----------------

Future<void> _wipeAppData() async {
  await const FlutterSecureStorage().deleteAll();
  await deleteDatabase(p.join(await getDatabasesPath(), 'homehub.db'));
}

final _dio = Dio(BaseOptions(baseUrl: server, connectTimeout: const Duration(seconds: 8), receiveTimeout: const Duration(seconds: 20)));

/// A separate API session for checks and clean-up (its own device entry, removed by [_withApi]).
Future<T> _withApi<T>(Future<T> Function(Options auth) body) async {
  final r = await _dio.post<Map<String, dynamic>>('/api/v1/auth/token', data: {'email': email, 'password': password, 'deviceName': 'Integration check $runId'});
  final auth = Options(headers: {'Authorization': 'Bearer ${r.data!['accessToken']}'});
  try {
    return await body(auth);
  } finally {
    await _dio.post<void>('/api/v1/auth/logout', options: auth);
  }
}

Future<List<Map<String, dynamic>>> _expensesTagged(Options auth) async {
  final r = await _dio.get<Map<String, dynamic>>('/api/v1/expenses/', queryParameters: {'q': tag, 'limit': 500}, options: auth);
  return (r.data!['items'] as List).cast<Map<String, dynamic>>();
}

/// Descriptions of this run's expenses on the server.
Future<List<String>> serverExpenses() => _withApi((auth) async => [for (final e in await _expensesTagged(auth)) e['description'] as String]);

/// Names of the account's signed-in devices on the server.
Future<List<String>> serverDevices() => _withApi((auth) async {
  final r = await _dio.get<List<dynamic>>('/api/v1/auth/devices', options: auth);
  return [for (final d in r.data!) (d as Map)['name'] as String];
});

Future<void> _cleanUpServer() async {
  await _withApi((auth) async {
    for (final e in await _expensesTagged(auth)) {
      await _dio.delete<void>('/api/v1/expenses/${e['id']}', options: auth);
    }
    final r = await _dio.get<List<dynamic>>('/api/v1/auth/devices', options: auth);
    for (final d in r.data!.cast<Map<String, dynamic>>()) {
      if (d['name'] == deviceName) await _dio.delete<void>('/api/v1/auth/devices/${d['id']}', options: auth);
    }
  });
  await _wipeAppData();
}
