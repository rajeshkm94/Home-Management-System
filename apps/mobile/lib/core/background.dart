import 'package:flutter/widgets.dart';
import 'package:workmanager/workmanager.dart';

import '../api/client.dart';
import 'local_db.dart';
import 'outbox.dart';
import 'session.dart';

const syncTaskName = 'homehub.outbox.sync';

/// Runs in a background isolate (Android WorkManager), about every 15 minutes when there is a network:
/// sends what is waiting in the outbox even if the app is closed.
@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((task, _) async {
    WidgetsFlutterBinding.ensureInitialized();
    LocalDb? db;
    try {
      // Its own connection: closing the app's shared one here would break the running app.
      db = await LocalDb.open(singleInstance: false);
      if (await db.outboxCount() == 0) return true;
      final store = SessionStore();
      final servers = await store.servers();
      if (servers == null || await store.refreshToken() == null) return true;
      final api = ApiClient(store: store, tokens: TokenManager(store), servers: servers);
      final report = await Outbox(db).flush(api, userId: (await store.user())?.id);
      return !report.offline;   // false asks WorkManager to retry later with backoff
    } catch (_) {
      return false;
    } finally {
      await db?.close();
    }
  });
}

Future<void> registerBackgroundSync() async {
  await Workmanager().initialize(callbackDispatcher);
  await Workmanager().registerPeriodicTask(
    syncTaskName,
    syncTaskName,
    frequency: const Duration(minutes: 15),
    constraints: Constraints(networkType: NetworkType.connected),
    existingWorkPolicy: ExistingPeriodicWorkPolicy.keep,
  );
}
