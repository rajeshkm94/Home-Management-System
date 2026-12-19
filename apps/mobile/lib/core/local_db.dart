import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

/// The phone's own small database: a cache of recent lists (shown when the server cannot be reached)
/// and the outbox of changes made offline. Opened by the app and by the background sync task.
class LocalDb {
  LocalDb._(this.db);
  final Database db;

  /// The background sync task must pass [singleInstance] false. On Android sqflite shares one native
  /// connection per path across isolates, so the background task would otherwise get the app's own
  /// connection and its close() would close the database under the running app.
  static Future<LocalDb> open({String? path, bool singleInstance = true}) async {
    final file = path ?? p.join(await getDatabasesPath(), 'homehub.db');
    final db = await openDatabase(file, version: 1, singleInstance: singleInstance,
        // The app and the background task may write at the same moment: wait for the other's lock
        // instead of failing with "database is locked".
        onConfigure: (db) => db.rawQuery('PRAGMA busy_timeout = 5000'), onCreate: (db, _) async {
      await db.execute('CREATE TABLE cache (key TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL)');
      await db.execute('''CREATE TABLE outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        next_try_at INTEGER NOT NULL DEFAULT 0
      )''');
    });
    return LocalDb._(db);
  }

  // ---- cache ----
  Future<void> put(String key, Object? json) => db.insert('cache', {'key': key, 'json': jsonEncode(json), 'updated_at': DateTime.now().millisecondsSinceEpoch},
      conflictAlgorithm: ConflictAlgorithm.replace);

  Future<CachedValue?> get(String key) async {
    final rows = await db.query('cache', where: 'key = ?', whereArgs: [key]);
    if (rows.isEmpty) return null;
    return CachedValue(jsonDecode(rows.first['json'] as String), DateTime.fromMillisecondsSinceEpoch(rows.first['updated_at'] as int));
  }

  Future<void> clearCache() => db.delete('cache');

  // ---- outbox ----
  Future<int> enqueue(String kind, Map<String, dynamic> payload) =>
      db.insert('outbox', {'kind': kind, 'payload': jsonEncode(payload), 'created_at': DateTime.now().millisecondsSinceEpoch});

  Future<List<OutboxItem>> outbox() async =>
      (await db.query('outbox', orderBy: 'id')).map(OutboxItem.fromRow).toList();

  Future<int> outboxCount() async => Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM outbox')) ?? 0;

  Future<void> updateOutbox(int id, {Map<String, dynamic>? payload, int? attempts, String? lastError, int? nextTryAt}) => db.update(
        'outbox',
        {
          'payload': ?(payload == null ? null : jsonEncode(payload)),
          'attempts': ?attempts,
          'last_error': lastError,
          'next_try_at': ?nextTryAt,
        },
        where: 'id = ?',
        whereArgs: [id],
      );

  Future<void> removeOutbox(int id) => db.delete('outbox', where: 'id = ?', whereArgs: [id]);

  Future<void> close() => db.close();
}

class CachedValue {
  CachedValue(this.json, this.updatedAt);
  final Object? json;
  final DateTime updatedAt;
}

class OutboxItem {
  OutboxItem({required this.id, required this.kind, required this.payload, required this.createdAt, required this.attempts, this.lastError, required this.nextTryAt});
  final int id;
  final String kind;
  final Map<String, dynamic> payload;
  final DateTime createdAt;
  final int attempts;
  final String? lastError;
  final int nextTryAt;

  static OutboxItem fromRow(Map<String, Object?> r) => OutboxItem(
        id: r['id'] as int,
        kind: r['kind'] as String,
        payload: Map<String, dynamic>.from(jsonDecode(r['payload'] as String) as Map),
        createdAt: DateTime.fromMillisecondsSinceEpoch(r['created_at'] as int),
        attempts: r['attempts'] as int,
        lastError: r['last_error'] as String?,
        nextTryAt: r['next_try_at'] as int,
      );
}
