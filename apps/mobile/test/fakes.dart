import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:homehub/api/client.dart';
import 'package:homehub/api/models.g.dart';
import 'package:homehub/core/session.dart';

class Call {
  Call(this.method, this.url, this.headers, this.body);
  final String method;
  final String url;
  final Map<String, dynamic> headers;
  final Object? body;
  String get path => Uri.parse(url).path;
  String? get idempotencyKey => headers['Idempotency-Key'] as String?;
}

typedef Handler = Future<(int, Object?)> Function(Call call);

/// An HTTP adapter that answers from [handler] and records every request.
class FakeAdapter implements HttpClientAdapter {
  FakeAdapter(this.handler);
  Handler handler;
  final calls = <Call>[];
  final unreachable = <String>{};   // base URLs that refuse connections

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    final uri = o.uri;
    if (unreachable.any((b) => uri.toString().startsWith(b))) {
      throw DioException(requestOptions: o, type: DioExceptionType.connectionError, error: const SocketException('Connection refused'));
    }
    if (requestStream != null) await requestStream.drain<void>();
    final data = o.data;
    // Multipart uploads are recorded as their text fields (entityType, entityId, visibility).
    final sent = data is FormData ? {for (final f in data.fields) f.key: f.value} : data;
    final call = Call(o.method, uri.toString(), Map<String, dynamic>.from(o.headers), sent);
    calls.add(call);
    final (status, body) = await handler(call);
    return ResponseBody.fromString(jsonEncode(body ?? {}), status, headers: {
      Headers.contentTypeHeader: ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

Map<String, dynamic> tokenJson({String access = 'acc-1', String refresh = 'dev1.r1', int expiresIn = 900}) => {
      'accessToken': access,
      'tokenType': 'Bearer',
      'expiresIn': expiresIn,
      'refreshToken': refresh,
      'deviceId': 'dev1',
      'user': {'id': 1, 'email': 'a@home.test', 'name': 'Asha', 'role': 'admin', 'personId': 3, 'notificationPrefs': <String, dynamic>{}},
    };

Map<String, dynamic> expenseJson(int id, Map<String, dynamic> input) => {
      'id': id, 'amountPaise': input['amountPaise'], 'spentOn': input['spentOn'], 'description': input['description'],
      'categoryId': null, 'payerId': null, 'paymentMethod': 'upi', 'merchant': null, 'notes': null, 'isPrivate': false,
      'recurringId': null, 'createdBy': 1, 'createdAt': '2026-12-19T00:00:00.000Z',
    };

Map<String, dynamic> attachmentJson(int id) => {
      'id': id, 'entityType': 'expense', 'entityId': '1', 'filename': 'r.jpg', 'contentType': 'image/jpeg', 'size': 3,
      'sha256': 'x', 'visibility': 'shared', 'uploadedBy': 1, 'createdAt': '2026-12-19T00:00:00.000Z',
    };

const asha = {'id': 1, 'email': 'a@home.test', 'name': 'Asha', 'role': 'admin', 'personId': 3, 'notificationPrefs': <String, dynamic>{}};

/// An [ApiClientFactory] for the app's providers that talks to [adapter] and keeps its lock file in [lockDir].
ApiClient Function(SessionStore, Servers, void Function(String)) fakeApiFactory(FakeAdapter adapter, Directory lockDir) =>
    (store, servers, onSignedOut) => ApiClient(
          store: store,
          servers: servers,
          dio: Dio()..httpClientAdapter = adapter,
          tokens: TokenManager(store, bare: Dio()..httpClientAdapter = adapter, lockDir: () async => lockDir, onSignedOut: onSignedOut),
        );

class Harness {
  Harness._(this.store, this.adapter, this.tokens, this.api, this.lockDir, this.signedOut);
  final SessionStore store;
  final FakeAdapter adapter;
  final TokenManager tokens;
  final ApiClient api;
  final Directory lockDir;
  final List<String> signedOut;

  /// A signed-in session whose access token is still valid unless [expired].
  static Future<Harness> create(Handler handler, {bool expired = false, String? fallback}) async {
    FlutterSecureStorage.setMockInitialValues({});
    final store = SessionStore();
    await store.saveTokens(TokenResponse.fromJson(tokenJson(expiresIn: expired ? 0 : 900)));
    final adapter = FakeAdapter(handler);
    final lockDir = await Directory.systemTemp.createTemp('hh-lock');
    final signedOut = <String>[];
    final bare = Dio()..httpClientAdapter = adapter;
    final tokens = TokenManager(store, bare: bare, lockDir: () async => lockDir, onSignedOut: signedOut.add);
    final dio = Dio()..httpClientAdapter = adapter;
    final servers = Servers(primary: 'https://hh.ts.net', fallback: fallback);
    final api = ApiClient(store: store, tokens: tokens, servers: servers, dio: dio);
    return Harness._(store, adapter, tokens, api, lockDir, signedOut);
  }
}
