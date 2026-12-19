import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:homehub/api/client.dart';
import 'package:homehub/api/models.g.dart';
import 'package:homehub/core/format.dart';
import 'package:homehub/core/local_db.dart';
import 'package:homehub/core/outbox.dart';
import 'package:homehub/core/session.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'fakes.dart';

const milk = ExpenseInput(amountPaise: 4500, spentOn: '2026-12-19', description: 'Milk');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  group('format', () {
    test('parsePaise accepts what people type', () {
      expect(parsePaise('250'), 25000);
      expect(parsePaise('₹ 1,250.5'), 125050);
      expect(parsePaise('99.99'), 9999);
      expect(parsePaise('0'), isNull);
      expect(parsePaise('12.345'), isNull);
      expect(parsePaise('abc'), isNull);
    });
    test('inr uses Indian grouping', () {
      expect(inr(12345600), '₹1,23,456');
      expect(inr(12345650), '₹1,23,456.50');
    });
    test('server address is normalised', () {
      expect(Servers.normalize('homehub.tail1.ts.net/'), 'https://homehub.tail1.ts.net');
      expect(Servers.normalize('http://192.168.1.10'), 'http://192.168.1.10');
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

    Future<File> receipt() async => File('${files.path}/r.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff]);

    test('sends an expense, then its receipt, with idempotency keys, and empties the queue', () async {
      final h = await Harness.create((c) async => c.path == ApiPaths.expenseCreate ? (201, expenseJson(7, c.body as Map<String, dynamic>)) : (201, attachmentJson(9)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk, receipt: await receipt());
      final r = await outbox.flush(h.api);
      expect(r.sent, 1);
      expect(await db.outboxCount(), 0);
      expect(h.adapter.calls.map((c) => c.path), [ApiPaths.expenseCreate, ApiPaths.attachments]);
      expect(h.adapter.calls[0].idempotencyKey, endsWith(':e'));
      expect(h.adapter.calls[1].idempotencyKey, endsWith(':f'));
      expect(h.adapter.calls[0].headers['Authorization'], 'Bearer acc-1');
      expect(Directory('${files.path}/outbox').listSync(), isEmpty, reason: 'the kept copy of the receipt is deleted after upload');
    });

    test('offline: nothing is lost and the order is kept', () async {
      final h = await Harness.create((c) async => (201, expenseJson(1, c.body as Map<String, dynamic>)));
      h.adapter.unreachable.add('https://hh.ts.net');
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk);
      await outbox.addExpense(const ExpenseInput(amountPaise: 100, spentOn: '2026-12-19', description: 'Tea'));
      final r = await outbox.flush(h.api);
      expect(r.offline, isTrue);
      expect(r.sent, 0);
      expect(await db.outboxCount(), 2);
      h.adapter.unreachable.clear();
      final r2 = await outbox.flush(h.api);
      expect(r2.sent, 2);
      expect(h.adapter.calls.map((c) => (c.body as Map)['description']), ['Milk', 'Tea']);
    });

    test('a rejected item waits with its error; a server error is retried later', () async {
      var status = 400;
      final h = await Harness.create((c) async => (status, {'message': status == 400 ? 'amountPaise: too big' : 'boom'}));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk);
      final r = await outbox.flush(h.api);
      expect(r.failed, 1);
      final item = (await db.outbox()).single;
      expect(item.lastError, 'amountPaise: too big');
      expect(item.nextTryAt, greaterThan(DateTime.now().add(const Duration(days: 3650)).millisecondsSinceEpoch));
      // not retried automatically ...
      expect((await outbox.flush(h.api)).waiting, 1);
      // ... but "Send now" retries it
      status = 500;
      await outbox.flush(h.api, includeFailed: true);
      final again = (await db.outbox()).single;
      expect(again.attempts, 2);
      expect(again.nextTryAt, lessThan(DateTime.now().add(const Duration(hours: 2)).millisecondsSinceEpoch));
    });

    test('after the expense is saved but the receipt upload fails, a retry only uploads the receipt', () async {
      var uploadOk = false;
      final h = await Harness.create((c) async {
        if (c.path == ApiPaths.expenseCreate) return (201, expenseJson(7, c.body as Map<String, dynamic>));
        return uploadOk ? (201, attachmentJson(9)) : (503, {'message': 'busy'});
      });
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addExpense(milk, receipt: await receipt());
      await outbox.flush(h.api);
      expect((await db.outbox()).single.payload['expenseId'], 7);
      uploadOk = true;
      await outbox.flush(h.api, includeFailed: true);
      expect(await db.outboxCount(), 0);
      expect(h.adapter.calls.where((c) => c.path == ApiPaths.expenseCreate), hasLength(1));
    });

    test('bill scan: starts a scan, uploads to it, and remembers it for review', () async {
      final h = await Harness.create((c) async => c.path == ApiPaths.billScans
          ? (201, {'id': 42, 'status': 'awaiting_upload', 'attachmentId': null, 'parsed': null, 'rawText': null, 'error': null, 'billId': null, 'createdAt': 'x', 'updatedAt': 'x'})
          : (201, attachmentJson(5)));
      final outbox = Outbox(db, filesDir: () async => files);
      await outbox.addBillScan(await receipt());
      final r = await outbox.flush(h.api);
      expect(r.newBillScans, [42]);
      expect(await outbox.pendingBillScans(), [42]);
      await outbox.forgetBillScan(42);
      expect(await outbox.pendingBillScans(), isEmpty);
    });
  });

  group('tokens', () {
    test('an expired access token is refreshed once for many parallel requests', () async {
      var refreshes = 0;
      final h = await Harness.create((c) async {
        if (c.path == ApiPaths.authRefresh) {
          refreshes++;
          await Future<void>.delayed(const Duration(milliseconds: 50));
          return (200, tokenJson(access: 'acc-2', refresh: 'dev1.r2'));
        }
        return (200, <String, dynamic>{'id': 1, 'email': 'a@home.test', 'name': 'Asha', 'role': 'admin', 'personId': null, 'notificationPrefs': <String, dynamic>{}});
      }, expired: true);
      await Future.wait([h.api.me(), h.api.me(), h.api.me()]);
      expect(refreshes, 1);
      expect(await h.store.refreshToken(), 'dev1.r2');
      expect(h.adapter.calls.where((c) => c.path == ApiPaths.authMe).every((c) => c.headers['Authorization'] == 'Bearer acc-2'), isTrue);
    });

    test('a 401 refreshes and retries; a rejected refresh signs the phone out', () async {
      var meCalls = 0;
      final h = await Harness.create((c) async {
        if (c.path == ApiPaths.authRefresh) return (401, {'message': 'Invalid refresh token'});
        meCalls++;
        return (401, {'message': 'Unauthorized'});
      });
      await expectLater(h.api.me(), throwsA(isA<ApiError>().having((e) => e.status, 'status', 401)));
      expect(meCalls, 1);
      expect(h.signedOut, hasLength(1));
      expect(await h.store.refreshToken(), isNull);
    });

    test('falls back to the home Wi-Fi address and remembers it', () async {
      final h = await Harness.create((c) async => (200, {'id': 1, 'email': 'a@home.test', 'name': 'Asha', 'role': 'admin', 'personId': null, 'notificationPrefs': <String, dynamic>{}}),
          fallback: 'http://192.168.1.10');
      h.adapter.unreachable.add('https://hh.ts.net');
      final u = await h.api.me();
      expect(u.name, 'Asha');
      expect(h.adapter.calls.single.url, startsWith('http://192.168.1.10/'));
      expect(await h.store.activeServer(), 'http://192.168.1.10');
    });

    test('a stale lock file from a crashed refresh does not block forever', () async {
      final h = await Harness.create((c) async => (200, tokenJson(access: 'acc-3', refresh: 'dev1.r3')), expired: true);
      final lock = File('${h.lockDir.path}/token-refresh.lock')..writeAsStringSync('x');
      lock.setLastModifiedSync(DateTime.now().subtract(const Duration(minutes: 5)));
      expect(await h.tokens.accessToken('https://hh.ts.net'), 'acc-3');
      expect(lock.existsSync(), isFalse);
    });
  });
}
