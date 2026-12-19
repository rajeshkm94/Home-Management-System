import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../api/models.g.dart';

/// Where the server is: the Tailscale name first, then a LAN address as a fallback.
class Servers {
  const Servers({required this.primary, this.fallback});
  final String primary;
  final String? fallback;

  List<String> get all => [primary, if (fallback != null && fallback!.isNotEmpty) fallback!];

  /// "homehub.tail1234.ts.net" -> "https://homehub.tail1234.ts.net"; trailing slashes removed.
  static String normalize(String input) {
    var s = input.trim();
    if (s.isEmpty) return s;
    if (!s.startsWith(RegExp(r'https?://'))) s = 'https://$s';
    while (s.endsWith('/')) {
      s = s.substring(0, s.length - 1);
    }
    return s;
  }
}

/// Everything the app keeps about the signed-in account. Stored in the Android keystore-backed secure storage.
/// The background sync isolate reads the same store, so tokens are always re-read before use.
class SessionStore {
  SessionStore([FlutterSecureStorage? storage]) : _s = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  static const _primary = 'server.primary', _fallback = 'server.fallback', _active = 'server.active';
  static const _refresh = 'auth.refresh', _access = 'auth.access', _accessExp = 'auth.access_exp', _user = 'auth.user', _device = 'auth.device';
  static const _lock = 'app.lock';

  Future<Servers?> servers() async {
    final primary = await _s.read(key: _primary);
    if (primary == null || primary.isEmpty) return null;
    return Servers(primary: primary, fallback: await _s.read(key: _fallback));
  }

  Future<void> saveServers(Servers s) async {
    await _s.write(key: _primary, value: s.primary);
    if (s.fallback == null || s.fallback!.isEmpty) {
      await _s.delete(key: _fallback);
    } else {
      await _s.write(key: _fallback, value: s.fallback);
    }
  }

  Future<String?> activeServer() => _s.read(key: _active);
  Future<void> setActiveServer(String url) => _s.write(key: _active, value: url);

  Future<void> saveTokens(TokenResponse t) async {
    await _s.write(key: _refresh, value: t.refreshToken);
    await _s.write(key: _access, value: t.accessToken);
    await _s.write(key: _accessExp, value: DateTime.now().add(Duration(seconds: t.expiresIn)).millisecondsSinceEpoch.toString());
    await _s.write(key: _user, value: jsonEncode(t.user.toJson()));
    await _s.write(key: _device, value: t.deviceId);
  }

  Future<String?> refreshToken() => _s.read(key: _refresh);

  /// The stored access token if it is still valid for at least [margin].
  Future<String?> validAccessToken({Duration margin = const Duration(seconds: 60)}) async {
    final token = await _s.read(key: _access);
    final exp = int.tryParse(await _s.read(key: _accessExp) ?? '');
    if (token == null || exp == null) return null;
    return DateTime.now().add(margin).millisecondsSinceEpoch < exp ? token : null;
  }

  Future<User?> user() async {
    final j = await _s.read(key: _user);
    return j == null ? null : User.fromJson(jsonDecode(j) as Map<String, dynamic>);
  }

  Future<void> saveUser(User u) => _s.write(key: _user, value: jsonEncode(u.toJson()));
  Future<String?> deviceId() => _s.read(key: _device);

  Future<bool> lockEnabled() async => (await _s.read(key: _lock)) == 'true';
  Future<void> setLockEnabled(bool on) => _s.write(key: _lock, value: on.toString());

  Future<void> clearAuth() async {
    for (final k in [_refresh, _access, _accessExp, _user, _device]) {
      await _s.delete(key: k);
    }
  }
}

class SignedOutException implements Exception {
  SignedOutException([this.reason = 'Signed out']);
  final String reason;
  @override
  String toString() => reason;
}

/// Hands out access tokens and refreshes them.
///
/// The server rotates the refresh token on every use and treats a replayed old token as theft (the phone is
/// signed out). Two refreshes must therefore never run at once with the same token: inside one isolate a
/// shared Future does this, and between the app and the background sync isolate a lock file does.
class TokenManager {
  TokenManager(this.store, {this.onSignedOut, Dio? bare, Future<Directory> Function()? lockDir})
      : _bare = bare ??
            Dio(BaseOptions(
                connectTimeout: const Duration(seconds: 8), sendTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 20))),
        _lockDir = lockDir ?? getApplicationSupportDirectory;

  final SessionStore store;
  final void Function(String reason)? onSignedOut;
  final Dio _bare;
  final Future<Directory> Function() _lockDir;
  Future<String>? _inFlight;

  /// A valid access token, refreshing first when the stored one is about to expire.
  Future<String> accessToken(String baseUrl) async => await store.validAccessToken() ?? await refresh(baseUrl);

  /// Refresh now (e.g. after a 401). Concurrent callers share one refresh.
  Future<String> refresh(String baseUrl, {String? rejected}) {
    return _inFlight ??= _refreshLocked(baseUrl, rejected).whenComplete(() => _inFlight = null);
  }

  Future<String> _refreshLocked(String baseUrl, String? rejected) async {
    final lock = await _acquireLock();
    try {
      // Another isolate may have refreshed while we waited for the lock.
      final current = await store.validAccessToken();
      if (current != null && current != rejected) return current;
      final rt = await store.refreshToken();
      if (rt == null) {
        // Signed out elsewhere (e.g. the background sync isolate saw the refresh rejected): tell the UI,
        // or it would stay on the signed-in screens with every request failing.
        onSignedOut?.call('This phone was signed out. Please sign in again.');
        throw SignedOutException('Not signed in');
      }
      try {
        final res = await _bare.post<Map<String, dynamic>>('$baseUrl${ApiPaths.authRefresh}', data: {'refreshToken': rt});
        final t = TokenResponse.fromJson(res.data!);
        await store.saveTokens(t);
        return t.accessToken;
      } on DioException catch (e) {
        if (e.response?.statusCode == 401) {
          // Revoked from another device, expired, or replayed: this phone must sign in again.
          await store.clearAuth();
          onSignedOut?.call('This phone was signed out. Please sign in again.');
          throw SignedOutException('Session ended');
        }
        rethrow;
      }
    } finally {
      await _release(lock);
    }
  }

  /// A lock older than this is left over from a holder that crashed. It must be longer than a refresh can
  /// take (timeouts 8 + 10 + 20 s plus storage writes): if a live holder's lock were taken over, two refreshes
  /// could store tokens in the wrong order and the next refresh would sign the phone out.
  static const staleLockAge = Duration(seconds: 60);

  Future<File> _acquireLock() async {
    final f = File(p.join((await _lockDir()).path, 'token-refresh.lock'));
    final deadline = DateTime.now().add(const Duration(seconds: 45));   // a live holder finishes within ~40 s
    while (true) {
      try {
        await f.create(exclusive: true);
        return f;
      } on FileSystemException {
        // A holder that crashed leaves the file behind.
        try {
          final age = DateTime.now().difference(await f.lastModified());
          if (age > staleLockAge) await f.delete();
        } on FileSystemException {
          // removed meanwhile: try again
        }
        if (DateTime.now().isAfter(deadline)) throw TimeoutException('Token refresh lock busy');
        await Future<void>.delayed(const Duration(milliseconds: 150));
      }
    }
  }

  Future<void> _release(File f) async {
    try {
      await f.delete();
    } on FileSystemException {
      // already gone
    }
  }
}
