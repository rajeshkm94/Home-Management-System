import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api/client.dart';
import 'api/models.g.dart';
import 'core/local_db.dart';
import 'core/outbox.dart';
import 'core/session.dart';

/// Opened in main() before the app starts.
final localDbProvider = Provider<LocalDb>((ref) => throw UnimplementedError('overridden in main'));
final sessionStoreProvider = Provider<SessionStore>((ref) => SessionStore());
final outboxProvider = Provider<Outbox>((ref) => Outbox(ref.watch(localDbProvider)));

typedef ApiClientFactory = ApiClient Function(SessionStore store, Servers servers, void Function(String reason) onSignedOut);

/// Builds the API client for a server address. Tests replace it with one on a fake HTTP adapter.
final apiClientFactoryProvider = Provider<ApiClientFactory>((ref) =>
    (store, servers, onSignedOut) => ApiClient(store: store, tokens: TokenManager(store, onSignedOut: onSignedOut), servers: servers));

/// Network changes (the outbox is sent when the phone gets a network back). Tests replace it.
final connectivityProvider = Provider<Stream<List<ConnectivityResult>>>((ref) => Connectivity().onConnectivityChanged);

enum AuthStatus { loading, needsServer, signedOut, signedIn }

class SessionState {
  const SessionState(this.status, {this.servers, this.user, this.message});
  final AuthStatus status;
  final Servers? servers;
  final User? user;
  final String? message;
}

class SessionController extends StateNotifier<SessionState> {
  SessionController(this.ref) : super(const SessionState(AuthStatus.loading)) {
    _load();
  }
  final Ref ref;
  ApiClient? _api;

  SessionStore get _store => ref.read(sessionStoreProvider);

  ApiClient? get api => _api;

  Future<void> _load() async {
    Servers? servers;
    try {
      servers = await _store.servers();
      if (servers == null) {
        state = const SessionState(AuthStatus.needsServer);
        return;
      }
      _api = _build(servers);
      final user = await _store.user();
      final hasToken = await _store.refreshToken() != null;
      state = SessionState(user != null && hasToken ? AuthStatus.signedIn : AuthStatus.signedOut, servers: servers, user: user);
    } catch (_) {
      // Unreadable secure storage (e.g. the keystore key was lost after a restore): without this the app
      // would spin on the loading screen for ever. Start clean; the person signs in again.
      try {
        await _store.clearAuth();
      } catch (_) {
        // nothing more to do
      }
      state = SessionState(servers == null ? AuthStatus.needsServer : AuthStatus.signedOut,
          servers: servers, message: 'The saved sign-in could not be read. Please sign in again.');
    }
  }

  ApiClient _build(Servers servers) => ref.read(apiClientFactoryProvider)(_store, servers, (reason) {
        if (mounted) state = SessionState(AuthStatus.signedOut, servers: servers, message: reason);
      });

  Future<void> setServers(Servers servers) async {
    await _store.saveServers(servers);
    await _store.setActiveServer(servers.primary);
    _api = _build(servers);
    state = SessionState(state.status == AuthStatus.signedIn ? AuthStatus.signedIn : AuthStatus.signedOut, servers: servers, user: state.user);
  }

  Future<void> login(String email, String password, String deviceName) async {
    final api = _api;
    if (api == null) throw StateError('Enter the server address first');
    final t = await api.login(email, password, deviceName);
    await _store.saveTokens(t);
    state = SessionState(AuthStatus.signedIn, servers: state.servers, user: t.user);
    ref.read(syncProvider.notifier).sync();
  }

  /// Signs this phone out on the server too (the device entry is revoked), then forgets the tokens and cache.
  Future<void> logout() async {
    try {
      await _api?.logout();
    } catch (_) {
      // offline: the tokens are still removed here; revoke the device from Settings on the web later
    }
    await _store.clearAuth();
    await ref.read(localDbProvider).clearCache();
    state = SessionState(AuthStatus.signedOut, servers: state.servers);
  }

  void updateUser(User u) {
    _store.saveUser(u);
    state = SessionState(state.status, servers: state.servers, user: u);
  }
}

final sessionProvider = StateNotifierProvider<SessionController, SessionState>((ref) => SessionController(ref));

/// The API client of the signed-in session.
final apiProvider = Provider<ApiClient>((ref) {
  ref.watch(sessionProvider);
  final api = ref.read(sessionProvider.notifier).api;
  if (api == null) throw StateError('No server configured');
  return api;
});

/// Data loaded from the server, or from the phone's cache when the server is unreachable.
class Loaded<T> {
  Loaded(this.data, {this.cachedAt});
  final T data;
  final DateTime? cachedAt;
  bool get stale => cachedAt != null;
}

/// Fetches JSON, stores it in the cache, and falls back to the cached copy when offline.
Future<Loaded<T>> cached<T>(Ref ref, String key, Future<Object?> Function(ApiClient api) fetch, T Function(Object? json) decode) async {
  final db = ref.read(localDbProvider);
  try {
    final json = await fetch(ref.read(apiProvider));
    await db.put(key, json);
    return Loaded(decode(json));
  } on ApiError catch (e) {
    // Unreachable, or the server is there but failing (e.g. 502 from the proxy while the API restarts).
    if (!e.offline && (e.status ?? 0) < 500) rethrow;
    final hit = await db.get(key);
    if (hit == null) rethrow;
    return Loaded(decode(hit.json), cachedAt: hit.updatedAt);
  }
}

// ---- outbox / sync state ----
class SyncState {
  const SyncState({this.pending = 0, this.running = false, this.lastReport, this.lastError});
  final int pending;
  final bool running;
  final SyncReport? lastReport;
  final String? lastError;
}

class SyncController extends StateNotifier<SyncState> {
  SyncController(this.ref) : super(const SyncState()) {
    refreshCount();
    try {
      _sub = ref.read(connectivityProvider).listen((r) {
        if (r.any((c) => c != ConnectivityResult.none)) sync();
      }, onError: (Object _) {});
    } catch (_) {
      // no connectivity plugin (tests): the app still syncs on start, on resume and from the queue screen
    }
  }
  final Ref ref;
  StreamSubscription<List<ConnectivityResult>>? _sub;

  Future<void> refreshCount() async {
    if (!mounted) return;   // e.g. the unawaited sync after sign-in finishing after the app closed
    final n = await ref.read(localDbProvider).outboxCount();
    if (mounted) state = SyncState(pending: n, running: state.running, lastReport: state.lastReport, lastError: state.lastError);
  }

  Future<SyncReport?>? _current;

  /// Sends the outbox. A call while a sync is running waits for that one and returns its report
  /// (a screen that just queued an item then sees whether it went through).
  Future<SyncReport?> sync({bool includeFailed = false}) async {
    // The running pass may have started before this caller queued its item: wait, then run one more pass.
    while (_current != null) {
      try {
        await _current;
      } catch (_) {
        // that caller sees its own error
      }
    }
    if (!mounted) return null;
    late final Future<SyncReport?> next;
    next = _sync(includeFailed).whenComplete(() {
      if (identical(_current, next)) _current = null;
    });
    _current = next;
    return next;
  }

  Future<SyncReport?> _sync(bool includeFailed) async {
    if (!mounted) return null;
    final session = ref.read(sessionProvider);
    if (session.status != AuthStatus.signedIn) return null;
    final db = ref.read(localDbProvider);
    final count = await db.outboxCount();
    if (count == 0) {
      if (mounted) state = SyncState(pending: 0, lastReport: state.lastReport, lastError: state.lastError);
      return null;
    }
    if (mounted) state = SyncState(pending: count, running: true, lastReport: state.lastReport);
    try {
      final r = await ref.read(outboxProvider).flush(ref.read(apiProvider), includeFailed: includeFailed, userId: session.user?.id);
      final pending = await db.outboxCount();
      if (!mounted) return r;
      state = SyncState(pending: pending, lastReport: r.busy ? state.lastReport : r);
      if (r.sent > 0) ref.invalidate(refreshTickProvider);
      return r;
    } catch (e) {
      final pending = await db.outboxCount();
      if (mounted) state = SyncState(pending: pending, lastError: ApiError.from(e).message);
      return null;
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final syncProvider = StateNotifierProvider<SyncController, SyncState>((ref) => SyncController(ref));

/// Screens watch this; invalidating it reloads them (after a sync sent something).
final refreshTickProvider = Provider<int>((ref) => DateTime.now().millisecondsSinceEpoch);
