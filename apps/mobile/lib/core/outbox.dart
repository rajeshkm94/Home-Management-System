import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:uuid/uuid.dart';

import '../api/client.dart';
import '../api/models.g.dart';
import 'local_db.dart';

/// Kinds of work that can wait in the outbox until the server is reachable.
/// Every payload also has `userId`: the account that saved it (null in items saved before this was added).
abstract final class OutboxKind {
  static const expense = 'expense';     // {key, userId, input, receiptPath?, expenseId?}
  static const document = 'document';   // {key, userId, input, filePath, documentId?, private}
  static const billScan = 'bill_scan';  // {key, userId, filePath, scanId?}
}

/// Result of one sync pass.
class SyncReport {
  int sent = 0, failed = 0, waiting = 0;
  bool offline = false;
  /// True when another sync (the app or the background task) was already running: nothing was tried.
  bool busy = false;
  final List<int> newBillScans = [];
  /// Outbox item id -> the bill scan it created, so a screen can open the review of its own scan.
  final Map<int, int> billScanOf = {};
  /// Outbox item ids that reached the server in this pass.
  final Set<int> sentIds = {};
  @override
  String toString() => 'sent $sent, failed $failed, waiting $waiting${offline ? ' (offline)' : ''}';
}

/// Changes made on the phone are written here first, then sent in order. Each step carries an
/// Idempotency-Key, so a step whose response was lost is not applied twice when retried.
class Outbox {
  Outbox(this.db, {Future<Directory> Function()? filesDir}) : _filesDir = filesDir ?? getApplicationSupportDirectory;
  final LocalDb db;
  final Future<Directory> Function() _filesDir;
  static const _uuid = Uuid();
  static const pendingScansKey = 'bills.pending_scans';

  /// Copies [file] into the app's own folder, so it survives until it has been uploaded.
  Future<String> keepFile(File file) async {
    final dir = Directory(p.join((await _filesDir()).path, 'outbox'));
    await dir.create(recursive: true);
    final target = p.join(dir.path, '${_uuid.v4()}${p.extension(file.path).toLowerCase()}');
    await file.copy(target);
    return target;
  }

  Future<int> addExpense(ExpenseInput input, {File? receipt, int? userId}) async => db.enqueue(OutboxKind.expense, {
        'key': _uuid.v4(),
        'userId': userId,
        'input': input.toJson(),
        if (receipt != null) 'receiptPath': await keepFile(receipt),
      });

  Future<int> addDocument(DocumentInput input, File file, {int? userId}) async => db.enqueue(OutboxKind.document, {
        'key': _uuid.v4(),
        'userId': userId,
        'input': input.toJson(),
        'filePath': await keepFile(file),
        'private': input.isPrivate ?? false,
      });

  Future<int> addBillScan(File file, {int? userId}) async =>
      db.enqueue(OutboxKind.billScan, {'key': _uuid.v4(), 'userId': userId, 'filePath': await keepFile(file)});

  bool _running = false;

  /// A flush lock older than this belongs to a holder that crashed (the holder touches it after every item).
  static const staleLockAge = Duration(minutes: 10);

  /// Sends everything that is due. Stops at the first "server unreachable" (the rest keeps its order).
  ///
  /// Only one flush runs at a time, in this isolate and across the app and the background task (a lock file):
  /// two at once would send the same item twice and delete its file under the other.
  /// Items saved by another account than [userId] are left alone (they would be saved under the wrong name).
  Future<SyncReport> flush(ApiClient api, {bool includeFailed = false, int? userId}) async {
    final report = SyncReport();
    if (_running) return report..busy = true;
    _running = true;
    File? lock;
    try {
      lock = await _tryLock();
      if (lock == null) return report..busy = true;
      for (final item in await db.outbox()) {
        final now = DateTime.now().millisecondsSinceEpoch;
        final owner = item.payload['userId'];
        if (owner != null && userId != null && owner != userId) {
          report.waiting++;
          await db.updateOutbox(item.id, lastError: 'Saved by another account. Sign in as that account to send it, or delete it.');
          continue;
        }
        if (!includeFailed && item.nextTryAt > now) {
          report.waiting++;
          continue;
        }
        try {
          final done = await _send(api, item, report);
          await db.removeOutbox(item.id);
          // Kept files go only after the item is gone: a crash in between must not leave an item whose file is missing.
          for (final path in done) {
            await _delete(path);
          }
          report.sent++;
          report.sentIds.add(item.id);
          await _touch(lock);
        } on ApiError catch (e) {
          if (e.offline) {
            report.offline = true;
            break;
          }
          if (e.status == 401) rethrow;   // signed out: nothing more can be sent
          final attempts = item.attempts + 1;
          // A rejected request (bad data, record gone) waits for the person to fix or delete it;
          // a server error is retried with backoff (1, 2, 4 ... 60 minutes).
          final next = e.permanent ? 1 << 62 : now + Duration(minutes: (1 << (attempts - 1).clamp(0, 6)).clamp(1, 60)).inMilliseconds;
          await db.updateOutbox(item.id, attempts: attempts, lastError: e.message, nextTryAt: next);
          report.failed++;
        }
      }
    } finally {
      if (lock != null) await _delete(lock.path);
      _running = false;
    }
    return report;
  }

  Future<File?> _tryLock() async {
    final f = File(p.join((await _filesDir()).path, 'outbox-flush.lock'));
    for (var i = 0; i < 2; i++) {
      try {
        await f.create(recursive: true, exclusive: true);
        return f;
      } on FileSystemException {
        try {
          if (DateTime.now().difference(await f.lastModified()) <= staleLockAge) return null;
          await f.delete();
        } on FileSystemException {
          // released meanwhile: try once more
        }
      }
    }
    return null;
  }

  Future<void> _touch(File lock) async {
    try {
      await lock.setLastModified(DateTime.now());
    } on FileSystemException {
      // ignore
    }
  }

  /// Sends one item; returns the kept files that can be deleted once the item is removed.
  Future<List<String>> _send(ApiClient api, OutboxItem item, SyncReport report) async {
    final pl = Map<String, dynamic>.from(item.payload);
    final key = pl['key'] as String;
    Future<void> save() => db.updateOutbox(item.id, payload: pl, attempts: item.attempts, lastError: item.lastError);

    switch (item.kind) {
      case OutboxKind.expense:
        if (pl['expenseId'] == null) {
          final e = await api.createExpense(ExpenseInput.fromJson(Map<String, dynamic>.from(pl['input'] as Map)), key: '$key:e');
          pl['expenseId'] = e.id;
          await save();
        }
        final receipt = pl['receiptPath'] as String?;
        if (receipt != null) {
          // The receipt of a private expense is private too (the server does not guard expense attachments).
          final private = (pl['input'] as Map)['isPrivate'] == true;
          await api.upload('expense', pl['expenseId'], _existing(receipt), key: '$key:f', private: private);
          return [receipt];
        }
        return const [];
      case OutboxKind.document:
        if (pl['documentId'] == null) {
          final d = await api.createDocument(DocumentInput.fromJson(Map<String, dynamic>.from(pl['input'] as Map)), key: '$key:d');
          pl['documentId'] = d.id;
          await save();
        }
        final path = pl['filePath'] as String;
        await api.upload('document', pl['documentId'], _existing(path), key: '$key:f', private: pl['private'] == true);
        return [path];
      case OutboxKind.billScan:
        if (pl['scanId'] == null) {
          final s = await api.startBillScan(key: '$key:s');
          pl['scanId'] = s.id;
          await save();
        }
        final path = pl['filePath'] as String;
        await api.upload('bill_scan', pl['scanId'], _existing(path), key: '$key:f');
        await rememberBillScan(pl['scanId'] as int);
        report.newBillScans.add(pl['scanId'] as int);
        report.billScanOf[item.id] = pl['scanId'] as int;
        return [path];
      default:
        throw ApiError('Unknown outbox item "${item.kind}"', status: 400);
    }
  }

  /// The kept copy of a file, or a permanent error when it is gone (retrying cannot bring it back).
  static File _existing(String path) {
    final f = File(path);
    if (!f.existsSync()) throw ApiError('The file saved on the phone is missing. Delete this item and add it again.', status: 410);
    return f;
  }

  /// Bill scans uploaded from this phone that still need the person to check the read values and save the bill.
  Future<List<int>> pendingBillScans() async => ((await db.get(pendingScansKey))?.json as List?)?.cast<int>() ?? <int>[];

  Future<void> rememberBillScan(int id) async {
    final ids = await pendingBillScans();
    if (!ids.contains(id)) await db.put(pendingScansKey, [...ids, id]);
  }

  Future<void> forgetBillScan(int id) async => db.put(pendingScansKey, (await pendingBillScans()).where((x) => x != id).toList());

  /// Removes a waiting item and its copied file.
  Future<void> discard(OutboxItem item) async {
    for (final k in ['receiptPath', 'filePath']) {
      final path = item.payload[k] as String?;
      if (path != null) await _delete(path);
    }
    await db.removeOutbox(item.id);
  }

  Future<void> _delete(String path) async {
    try {
      await File(path).delete();
    } on FileSystemException {
      // already removed
    }
  }
}
