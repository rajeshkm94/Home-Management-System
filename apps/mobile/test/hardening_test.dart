import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homehub/api/client.dart';
import 'package:homehub/api/models.g.dart';
import 'package:homehub/app_state.dart';
import 'package:homehub/core/format.dart';
import 'package:homehub/core/local_db.dart';
import 'package:homehub/core/outbox.dart';
import 'package:homehub/core/session.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'fakes.dart';

const milk = ExpenseInput(amountPaise: 4500, spentOn: '2026-12-19', description: 'Milk');

Map<String, dynamic> scanJson(int id) =>
    {'id': id, 'status': 'awaiting_upload', 'attachmentId': null, 'parsed': null, 'rawText': null, 'error': null, 'billId': null, 'createdAt': 'x', 'updatedAt': 'x'};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  group('format (India time)', () {
    test('today in India starts at 18:30 UTC', () {
      expect(todayIst(DateTime.utc(2026, 12, 18, 18, 29, 59)), '2026-12-18');
      expect(todayIst(DateTime.utc(2026, 12, 18, 18, 30)), '2026-12-19');
      expect(todayIst(DateTime.utc(2026, 12, 31, 20)), '2027-01-01');
    });

    test('timestamps are shown in India time', () {
      expect(niceDateTime('2026-12-18T20:00:00Z'), '19 Dec, 1:30 am');
      expect(niceDateTime('2026-12-19T15:30:00+05:30'), '19 Dec, 3:30 pm');
      expect(niceDateTime('2026-12-19T06:30:00.000Z'), '19 Dec, 12:00 pm');
      expect(niceDateTime(null), '');
      expect(niceDateTime('not a date'), 'not a date');
    });

    test('dates', () {
      expect(niceDate('2026-12-19'), '19 Dec 2026');
      expect(niceDate(null), '');
      expect(isoDate(DateTime(987, 3, 4)), '0987-03-04');
    });

    test('daysUntil and relativeDays count calendar days from today in India', () {
      final today = DateTime.parse('${todayIst()}T00:00:00Z');
      String plus(int n) => isoDate(today.add(Duration(days: n)));
      expect(daysUntil(plus(0)), 0);
      expect(relativeDays(plus(0)), 'today');
      expect(relativeDays(plus(1)), 'tomorrow');
      expect(relativeDays(plus(-1)), 'yesterday');
      expect(relativeDays(plus(10)), 'in 10 days');
      expect(relativeDays(plus(-3)), '3 days ago');
      expect(daysUntil('${plus(200)}T10:00:00Z'), 200, reason: 'a timestamp counts by its date; no off-by-one across daylight saving');
    });

    test('parsePaise refuses what the server would reject, without throwing', () {
      expect(parsePaise('20000000'), maxPaise);
      expect(parsePaise('20000000.01'), isNull);
      expect(parsePaise('99999999999999999999999'), isNull);
      expect(parsePaise('.5'), isNull);
    });
  });

  group('outbox', () {
    late LocalDb db;
    late Directory files;
    setUp(() async {
      db = await LocalDb.open(path: inMemoryDatabasePath);
      files = await Directory.systemTemp.createTemp('hh-files');
    });
    tearDown(() async => db.close());

    Future<File> photo() async => File('${files.path}/r.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff]);

    test('discard removes the item and its kept file', () async {
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk, receipt: await photo());
      final item = (await db.outbox()).single;
      final kept = File(item.payload['receiptPath'] as String);
      expect(kept.existsSync(), isTrue);
      await outbox.discard(item);
      expect(await db.outboxCount(), 0);
      expect(kept.existsSync(), isFalse);
    });

    test('the receipt of a private expense is uploaded as private', () async {
      final h = await Harness.create((c) async => c.path == ApiPaths.expenseCreate ? (201, expenseJson(7, c.body as Map<String, dynamic>)) : (201, attachmentJson(9)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(const ExpenseInput(amountPaise: 100, spentOn: '2026-12-19', description: 'Medicine', isPrivate: true), receipt: await photo());
      await outbox.addExpense(milk, receipt: await photo());
      expect((await outbox.flush(h.api)).sent, 2);
      final uploads = h.adapter.calls.where((c) => c.path == ApiPaths.attachments).map((c) => c.body as Map).toList();
      expect(uploads.map((u) => u['visibility']), ['private', 'shared']);
      expect(uploads.first['entityType'], 'expense');
      expect(uploads.first['entityId'], '7');
    });

    test('items saved by another account are not sent under this one', () async {
      final h = await Harness.create((c) async => (201, expenseJson(7, c.body as Map<String, dynamic>)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk, userId: 2);
      final r = await outbox.flush(h.api, userId: 1);
      expect(r.sent, 0);
      expect(r.waiting, 1);
      expect(h.adapter.calls, isEmpty);
      expect((await db.outbox()).single.lastError, contains('another account'));
      // back as the account that saved it: sent right away
      expect((await outbox.flush(h.api, userId: 2)).sent, 1);
    });

    test('a kept file that is gone parks the item instead of retrying for ever', () async {
      final h = await Harness.create((c) async => c.path == ApiPaths.billScans ? (201, scanJson(42)) : (201, attachmentJson(5)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addBillScan(await photo());
      File((await db.outbox()).single.payload['filePath'] as String).deleteSync();
      final r = await outbox.flush(h.api);
      expect(r.failed, 1);
      final item = (await db.outbox()).single;
      expect(item.lastError, contains('missing'));
      expect(item.nextTryAt, greaterThan(DateTime(3000).millisecondsSinceEpoch));
      expect(item.payload['scanId'], 42, reason: 'the scan already made on the server is kept');
      expect(h.adapter.calls.where((c) => c.path == ApiPaths.attachments), isEmpty);
    });

    test('the report says which scan each queued bill became', () async {
      var next = 40;
      final h = await Harness.create((c) async => c.path == ApiPaths.billScans ? (201, scanJson(++next)) : (201, attachmentJson(5)));
      final outbox = Outbox(db, filesDir: () async => files);
      final older = await outbox.addBillScan(await photo());
      final mine = await outbox.addBillScan(await photo());
      final r = await outbox.flush(h.api);
      expect(r.billScanOf, {older: 41, mine: 42});
      expect(r.sentIds, {older, mine});
      expect(await outbox.pendingBillScans(), [41, 42]);
    });

    test('one flush at a time across the app and the background task; a stale lock is taken over', () async {
      final h = await Harness.create((c) async => (201, expenseJson(7, c.body as Map<String, dynamic>)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk);
      final lock = File('${files.path}/outbox-flush.lock')..writeAsStringSync('');
      final r = await outbox.flush(h.api);
      expect(r.busy, isTrue);
      expect(h.adapter.calls, isEmpty);
      expect(await db.outboxCount(), 1);
      lock.setLastModifiedSync(DateTime.now().subtract(const Duration(minutes: 11)));
      expect((await outbox.flush(h.api)).sent, 1);
      expect(lock.existsSync(), isFalse, reason: 'released after the flush');
    });

    test('two flushes in one isolate do not send an item twice', () async {
      final h = await Harness.create((c) async {
        await Future<void>.delayed(const Duration(milliseconds: 30));
        return (201, expenseJson(7, c.body as Map<String, dynamic>));
      });
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk);
      final rs = await Future.wait([outbox.flush(h.api), outbox.flush(h.api)]);
      expect(rs.map((r) => r.sent), [1, 0]);
      expect(rs[1].busy, isTrue);
      expect(h.adapter.calls, hasLength(1));
    });
  });

  group('tokens', () {
    test('when the background task signed the phone out, the app is told', () async {
      final h = await Harness.create((c) async => (200, asha), expired: true);
      await h.store.clearAuth();
      await expectLater(h.api.me(), throwsA(isA<ApiError>().having((e) => e.status, 'status', 401)));
      expect(h.signedOut, hasLength(1));
      expect(h.adapter.calls, isEmpty);
    });

    test('an expired token is refreshed on the home Wi-Fi address when the main one is unreachable', () async {
      final h = await Harness.create(
          (c) async => c.path == ApiPaths.authRefresh ? (200, tokenJson(access: 'acc-2', refresh: 'dev1.r2')) : (200, asha),
          expired: true,
          fallback: 'http://192.168.1.10');
      h.adapter.unreachable.add('https://hh.ts.net');
      expect((await h.api.me()).name, 'Asha');
      expect(h.adapter.calls.map((c) => c.url), ['http://192.168.1.10${ApiPaths.authRefresh}', 'http://192.168.1.10${ApiPaths.authMe}']);
      expect(h.adapter.calls.last.headers['Authorization'], 'Bearer acc-2');
      expect(await h.store.refreshToken(), 'dev1.r2');
      expect(await h.store.activeServer(), 'http://192.168.1.10');
    });

    test('both addresses unreachable: an offline error, and the session is kept', () async {
      final h = await Harness.create((c) async => (200, asha), expired: true, fallback: 'http://192.168.1.10');
      h.adapter.unreachable.addAll(['https://hh.ts.net', 'http://192.168.1.10']);
      await expectLater(h.api.me(), throwsA(isA<ApiError>().having((e) => e.offline, 'offline', isTrue)));
      expect(h.signedOut, isEmpty);
      expect(await h.store.refreshToken(), 'dev1.r1');
    });
  });

  group('cached()', () {
    late LocalDb db;
    setUp(() async => db = await LocalDb.open(path: inMemoryDatabasePath));
    tearDown(() async => db.close());

    final probe = FutureProvider.autoDispose<Loaded<List<int>>>(
        (ref) => cached(ref, 'probe', (api) => api.getJsonList('/api/v1/probe'), (j) => [for (final x in j as List) (x as Map)['n'] as int]));

    test('stores what it loads and falls back to it when the server is unreachable or failing', () async {
      var status = 200;
      final h = await Harness.create((c) async => (status, status == 200 ? [{'n': 1}, {'n': 2}] : {'message': 'boom'}));
      final c = ProviderContainer(overrides: [localDbProvider.overrideWithValue(db), apiProvider.overrideWithValue(h.api)]);
      addTearDown(c.dispose);
      c.listen(probe, (_, _) {});

      final fresh = await c.read(probe.future);
      expect(fresh.data, [1, 2]);
      expect(fresh.stale, isFalse);

      h.adapter.unreachable.add('https://hh.ts.net');
      final offline = await c.refresh(probe.future);
      expect(offline.data, [1, 2]);
      expect(offline.stale, isTrue);
      expect(offline.cachedAt, isNotNull);

      h.adapter.unreachable.clear();
      status = 502;   // the proxy is up, the API is restarting
      expect((await c.refresh(probe.future)).stale, isTrue);

      status = 403;   // a real answer: shown as an error, not hidden behind old data
      await expectLater(c.refresh(probe.future), throwsA(isA<ApiError>().having((e) => e.status, 'status', 403)));
    });

    test('offline with nothing cached is an offline error', () async {
      final h = await Harness.create((c) async => (200, <Object>[]));
      h.adapter.unreachable.add('https://hh.ts.net');
      final c = ProviderContainer(overrides: [localDbProvider.overrideWithValue(db), apiProvider.overrideWithValue(h.api)]);
      addTearDown(c.dispose);
      c.listen(probe, (_, _) {});
      await expectLater(c.read(probe.future), throwsA(isA<ApiError>().having((e) => e.offline, 'offline', isTrue)));
    });
  });

  group('SessionController', () {
    late LocalDb db;
    late Directory lockDir;
    late Directory files;
    setUp(() async {
      db = await LocalDb.open(path: inMemoryDatabasePath);
      lockDir = await Directory.systemTemp.createTemp('hh-lock');
      files = await Directory.systemTemp.createTemp('hh-files');
    });
    tearDown(() async => db.close());

    ProviderContainer make(FakeAdapter adapter) {
      final c = ProviderContainer(overrides: [
        localDbProvider.overrideWithValue(db),
        outboxProvider.overrideWithValue(Outbox(db, filesDir: () async => files)),
        apiClientFactoryProvider.overrideWithValue(fakeApiFactory(adapter, lockDir)),
        connectivityProvider.overrideWithValue(const Stream.empty()),
      ]);
      addTearDown(c.dispose);
      return c;
    }

    Future<SessionState> loaded(ProviderContainer c) async {
      for (var i = 0; i < 200 && c.read(sessionProvider).status == AuthStatus.loading; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      return c.read(sessionProvider);
    }

    Future<void> signedInStore({bool expired = false}) async {
      FlutterSecureStorage.setMockInitialValues({});
      final store = SessionStore();
      await store.saveServers(const Servers(primary: 'https://hh.ts.net'));
      await store.saveTokens(TokenResponse.fromJson(tokenJson(expiresIn: expired ? 0 : 900)));
    }

    test('first run asks for the server; sign-in stores the tokens; sign-out revokes and forgets', () async {
      FlutterSecureStorage.setMockInitialValues({});
      final adapter = FakeAdapter((c) async => switch (c.path) {
            ApiPaths.authToken => (200, tokenJson()),
            ApiPaths.authLogout => (200, {'ok': true}),
            _ => (404, {'message': 'not here'}),
          });
      final c = make(adapter);
      expect((await loaded(c)).status, AuthStatus.needsServer);

      final ctl = c.read(sessionProvider.notifier);
      await ctl.setServers(const Servers(primary: 'https://hh.ts.net'));
      expect(c.read(sessionProvider).status, AuthStatus.signedOut);
      await ctl.login('a@home.test', 'pw', 'Pixel 8');
      final s = c.read(sessionProvider);
      expect(s.status, AuthStatus.signedIn);
      expect(s.user?.name, 'Asha');
      final login = adapter.calls.single;
      expect(login.url, 'https://hh.ts.net${ApiPaths.authToken}');
      expect(login.body, {'email': 'a@home.test', 'password': 'pw', 'deviceName': 'Pixel 8'});
      expect(login.headers['Authorization'], isNull);
      final store = c.read(sessionStoreProvider);
      expect(await store.refreshToken(), 'dev1.r1');

      await db.put('dashboard', {'cached': true});
      await ctl.logout();
      expect(c.read(sessionProvider).status, AuthStatus.signedOut);
      expect(adapter.calls.last.path, ApiPaths.authLogout);
      expect(adapter.calls.last.headers['Authorization'], 'Bearer acc-1');
      expect(await store.refreshToken(), isNull);
      expect(await store.user(), isNull);
      expect(await db.get('dashboard'), isNull, reason: 'the offline copy is removed');
      expect((await store.servers())?.primary, 'https://hh.ts.net', reason: 'the server address is kept');
    });

    test('a wrong password leaves the phone signed out', () async {
      FlutterSecureStorage.setMockInitialValues({'server.primary': 'https://hh.ts.net'});
      final c = make(FakeAdapter((c) async => (401, {'message': 'Wrong email or password'})));
      expect((await loaded(c)).status, AuthStatus.signedOut);
      await expectLater(c.read(sessionProvider.notifier).login('a@home.test', 'nope', 'Pixel'),
          throwsA(isA<ApiError>().having((e) => e.message, 'message', 'Wrong email or password')));
      expect(c.read(sessionProvider).status, AuthStatus.signedOut);
      expect(await c.read(sessionStoreProvider).refreshToken(), isNull);
    });

    test('sign-out offline still forgets the tokens', () async {
      await signedInStore();
      final adapter = FakeAdapter((c) async => (200, {'ok': true}))..unreachable.add('https://hh.ts.net');
      final c = make(adapter);
      expect((await loaded(c)).status, AuthStatus.signedIn);
      await c.read(sessionProvider.notifier).logout();
      expect(c.read(sessionProvider).status, AuthStatus.signedOut);
      expect(await c.read(sessionStoreProvider).refreshToken(), isNull);
    });

    test('a refresh token rejected by the server shows the sign-in screen with a message', () async {
      await signedInStore(expired: true);
      final c = make(FakeAdapter((c) async => (401, {'message': 'Invalid refresh token'})));
      expect((await loaded(c)).status, AuthStatus.signedIn);
      await expectLater(c.read(apiProvider).me(), throwsA(isA<ApiError>()));
      final s = c.read(sessionProvider);
      expect(s.status, AuthStatus.signedOut);
      expect(s.message, contains('signed out'));
      expect(s.servers?.primary, 'https://hh.ts.net');
    });

    test('an unreadable saved sign-in does not hang on the loading screen', () async {
      FlutterSecureStorage.setMockInitialValues({'server.primary': 'https://hh.ts.net', 'auth.user': '{broken', 'auth.refresh': 'dev1.r1'});
      final c = make(FakeAdapter((c) async => (200, {})));
      final s = await loaded(c);
      expect(s.status, AuthStatus.signedOut);
      expect(s.message, contains('could not be read'));
      expect(await c.read(sessionStoreProvider).refreshToken(), isNull);
    });

    test('a sync asked for while one runs waits for it instead of being skipped, and nothing is sent twice', () async {
      await signedInStore();
      final adapter = FakeAdapter((c) async {
        await Future<void>.delayed(const Duration(milliseconds: 30));
        return (201, expenseJson(7, c.body as Map<String, dynamic>));
      });
      final c = make(adapter);
      expect((await loaded(c)).status, AuthStatus.signedIn);
      await c.read(outboxProvider).addExpense(milk, userId: 1);
      final sync = c.read(syncProvider.notifier);
      final rs = await Future.wait([sync.sync(), sync.sync()]);
      expect(rs[0]?.sent, 1);
      expect(rs[1], isNull, reason: 'the second pass found nothing left to send');
      expect(adapter.calls.where((x) => x.path == ApiPaths.expenseCreate), hasLength(1));
      expect(c.read(syncProvider).pending, 0);
      expect(c.read(syncProvider).running, isFalse);
    });
  });
}
