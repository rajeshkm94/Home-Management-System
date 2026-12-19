import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homehub/api/models.g.dart';
import 'package:homehub/app_state.dart';
import 'package:homehub/core/format.dart';
import 'package:homehub/core/local_db.dart';
import 'package:homehub/core/security.dart';
import 'package:homehub/features/lists_screens.dart';
import 'package:homehub/features/login_screen.dart';
import 'package:local_auth/local_auth.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'fakes.dart';

Map<String, dynamic> reminderJson(String dueAt) => {
      'id': 5, 'ownerUserId': 1, 'title': 'Pay rent', 'notes': null, 'entityType': null, 'entityId': null, 'startAt': '2026-01-01T03:30:00.000Z',
      'dueAt': dueAt, 'rrule': 'FREQ=MONTHLY', 'snoozedUntil': null, 'status': 'pending', 'channels': ['ntfy'], 'lastFiredAt': null, 'fireCount': 0,
      'doneAt': null, 'createdAt': '2026-01-01T00:00:00.000Z',
    };

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  group('LoginScreen', () {
    late LocalDb db;
    late Directory lockDir;
    late FakeAdapter adapter;
    late ProviderContainer container;

    Future<void> pumpLogin(WidgetTester tester) async {
      // A tall phone, so the whole form is built (it is a lazy list).
      await tester.binding.setSurfaceSize(const Size(800, 1800));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      FlutterSecureStorage.setMockInitialValues({});
      adapter = FakeAdapter((c) async => (200, tokenJson()));
      await tester.runAsync(() async {
        db = await LocalDb.open(path: inMemoryDatabasePath);
        lockDir = await Directory.systemTemp.createTemp('hh-lock');
      });
      container = ProviderContainer(overrides: [
        localDbProvider.overrideWithValue(db),
        apiClientFactoryProvider.overrideWithValue(fakeApiFactory(adapter, lockDir)),
        connectivityProvider.overrideWithValue(const Stream.empty()),
      ]);
      addTearDown(container.dispose);
      await tester.pumpWidget(UncontrolledProviderScope(container: container, child: const MaterialApp(home: LoginScreen())));
      await tester.pump();
    }

    Finder field(String label) => find.widgetWithText(TextFormField, label);

    testWidgets('checks the fields before anything is sent', (tester) async {
      await pumpLogin(tester);
      await tester.tap(find.text('Sign in'));
      await tester.pump();
      expect(find.text('Enter the server address'), findsOneWidget);
      expect(find.text('Enter your email'), findsOneWidget);
      expect(find.text('Enter your password'), findsOneWidget);

      await tester.enterText(field('Server address'), 'not a host');
      await tester.enterText(field('Home Wi-Fi address (optional)'), 'bad host');
      await tester.enterText(field('Email'), 'a@home.test');
      await tester.enterText(field('Password'), 'secret');
      await tester.tap(find.text('Sign in'));
      await tester.pump();
      expect(find.text('Not a valid address'), findsNWidgets(2));
      expect(adapter.calls, isEmpty);
      expect(container.read(sessionProvider).status, AuthStatus.needsServer);
    });

    testWidgets('signs in with a bare Tailscale name (https is added)', (tester) async {
      await pumpLogin(tester);
      await tester.enterText(field('Server address'), 'homehub.tail1.ts.net/');
      await tester.enterText(field('Email'), ' a@home.test ');
      await tester.enterText(field('Password'), 'secret');
      await tester.enterText(field('Name of this phone'), 'Pixel 8');
      await tester.runAsync(() async {
        await tester.tap(find.text('Sign in'));
        for (var i = 0; i < 100 && container.read(sessionProvider).status != AuthStatus.signedIn; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 10));
        }
        await Future<void>.delayed(const Duration(milliseconds: 100));   // the sync started after sign-in
      });
      await tester.pump();
      expect(container.read(sessionProvider).status, AuthStatus.signedIn);
      final login = adapter.calls.single;
      expect(login.url, 'https://homehub.tail1.ts.net${ApiPaths.authToken}');
      expect(login.body, {'email': 'a@home.test', 'password': 'secret', 'deviceName': 'Pixel 8'});
    });
  });

  group('AppLock', () {
    Future<void> pumpLock(WidgetTester tester, Future<bool> Function() auth) async {
      FlutterSecureStorage.setMockInitialValues({'app.lock': 'true'});
      await tester.pumpWidget(ProviderScope(
        overrides: [connectivityProvider.overrideWithValue(const Stream.empty())],
        child: MaterialApp(home: AppLock(authenticate: auth, child: const Text('secret data'))),
      ));
      await tester.pump();
      await tester.pump();
    }

    testWidgets('opens after a successful check', (tester) async {
      await pumpLock(tester, () async => true);
      expect(find.text('secret data'), findsOneWidget);
    });

    testWidgets('stays locked when the prompt is cancelled (Back) or locked out', (tester) async {
      for (final code in [LocalAuthExceptionCode.userCanceled, LocalAuthExceptionCode.temporaryLockout, LocalAuthExceptionCode.systemCanceled]) {
        await pumpLock(tester, () async => throw LocalAuthException(code: code));
        expect(find.text('secret data'), findsNothing, reason: code.name);
        expect(find.text('HomeHub is locked'), findsOneWidget);
      }
      await pumpLock(tester, () async => false);
      expect(find.text('secret data'), findsNothing);
    });

    testWidgets('opens when the phone has no screen lock any more (not locked out of their own data)', (tester) async {
      await pumpLock(tester, () async => throw const LocalAuthException(code: LocalAuthExceptionCode.noCredentialsSet));
      expect(find.text('secret data'), findsOneWidget);
    });

    testWidgets('no prompt when the app lock is off', (tester) async {
      FlutterSecureStorage.setMockInitialValues({});
      var asked = 0;
      await tester.pumpWidget(ProviderScope(
        child: MaterialApp(home: AppLock(authenticate: () async => ++asked > 0, child: const Text('secret data'))),
      ));
      await tester.pump();
      await tester.pump();
      expect(find.text('secret data'), findsOneWidget);
      expect(asked, 0);
    });
  });

  testWidgets('swiping a repeating reminder done shows its next time instead of crashing', (tester) async {
    var dueAt = '2026-01-01T03:30:00.000Z';
    late Harness h;
    await tester.runAsync(() async {
      h = await Harness.create((c) async {
        if (c.path == ApiPaths.reminderDone(5)) dueAt = '2026-02-01T03:30:00.000Z';   // the next month
        return (200, reminderJson(dueAt));
      });
    });
    await tester.pumpWidget(ProviderScope(
      overrides: [
        apiProvider.overrideWithValue(h.api),
        remindersProvider.overrideWith((ref) async => Loaded([Reminder.fromJson(reminderJson(dueAt))])),
      ],
      child: const MaterialApp(home: Scaffold(body: RemindersScreen())),
    ));
    await tester.pumpAndSettle();
    expect(find.textContaining(niceDateTime('2026-01-01T03:30:00.000Z')), findsOneWidget);

    await tester.drag(find.byType(Dismissible), const Offset(600, 0));
    // The slide-out, then the server is asked (confirmDismiss), then the list reloads.
    for (var i = 0; i < 15; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(h.adapter.calls.single.path, ApiPaths.reminderDone(5));
    expect(find.textContaining(niceDateTime('2026-02-01T03:30:00.000Z')), findsOneWidget);
    expect(find.text('Pay rent'), findsOneWidget);
  });
}
