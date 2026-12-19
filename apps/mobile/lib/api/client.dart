import 'dart:io';

import 'package:dio/dio.dart';
import 'package:path/path.dart' as p;

import '../core/session.dart';
import 'models.g.dart';

/// Error shown to the person. [offline] is true when the server could not be reached at all.
class ApiError implements Exception {
  ApiError(this.message, {this.status, this.offline = false});
  final String message;
  final int? status;
  final bool offline;

  /// 4xx other than 401/408/429: the request itself is wrong and retrying will not help.
  bool get permanent => status != null && status! >= 400 && status! < 500 && ![401, 408, 429].contains(status);

  @override
  String toString() => message;

  static ApiError from(Object e) {
    if (e is ApiError) return e;
    if (e is SignedOutException) return ApiError(e.reason, status: 401);
    if (e is DioException) {
      final r = e.response;
      if (r == null) {
        return ApiError('Cannot reach the HomeHub server. Check Wi-Fi or Tailscale.', offline: true);
      }
      final data = r.data;
      final msg = data is Map && data['message'] is String ? data['message'] as String : 'Server error (${r.statusCode})';
      return ApiError(msg, status: r.statusCode);
    }
    return ApiError(e.toString());
  }
}

/// Typed access to the HomeHub REST API (same API the web app uses). Paths and models come from
/// models.g.dart, generated from docs/openapi.json.
class ApiClient {
  ApiClient({required this.store, required this.tokens, required this.servers, Dio? dio, this.userAgent = 'HomeHub-Android'})
      : dio = dio ?? Dio() {
    this.dio.options
      ..connectTimeout = const Duration(seconds: 6)
      ..receiveTimeout = const Duration(seconds: 60)
      ..sendTimeout = const Duration(seconds: 120)
      ..headers['User-Agent'] = userAgent;
    this.dio.interceptors.add(InterceptorsWrapper(onRequest: _onRequest, onError: _onError));
  }

  final SessionStore store;
  final TokenManager tokens;
  final Servers servers;
  final Dio dio;
  final String userAgent;
  String? _active;

  /// The server address that answered last (Tailscale or LAN).
  Future<String> baseUrl() async {
    if (_active != null) return _active!;
    final saved = await store.activeServer();
    _active = saved != null && servers.all.contains(saved) ? saved : servers.primary;
    return _active!;
  }

  Future<void> _onRequest(RequestOptions o, RequestInterceptorHandler h) async {
    try {
      // A retry on the other address keeps the base it was given.
      if (o.extra['fixedBase'] != true) o.baseUrl = await baseUrl();
      if (o.extra['noAuth'] != true) {
        o.headers['Authorization'] = 'Bearer ${await tokens.accessToken(o.baseUrl)}';
      }
      h.next(o);
    } on DioException catch (e) {
      // The token refresh could not reach this address: pass it on as this request's error, so the error
      // handler below tries the other address (Tailscale <-> LAN) instead of reporting "offline".
      if (_isUnreachable(e)) {
        return h.reject(DioException(requestOptions: o, type: e.type, error: e.error, message: e.message), true);
      }
      h.reject(e);
    } catch (e) {
      h.reject(DioException(requestOptions: o, error: e, type: e is SignedOutException ? DioExceptionType.badResponse : DioExceptionType.unknown,
          response: e is SignedOutException ? Response(requestOptions: o, statusCode: 401, data: {'message': e.reason}) : null));
    }
  }

  Future<void> _onError(DioException e, ErrorInterceptorHandler h) async {
    final o = e.requestOptions;
    // Expired or rejected access token: refresh once and retry.
    if (e.response?.statusCode == 401 && o.extra['noAuth'] != true && o.extra['retried401'] != true) {
      try {
        final sent = (o.headers['Authorization'] as String?)?.replaceFirst('Bearer ', '');
        final token = await tokens.refresh(o.baseUrl, rejected: sent);
        o.extra['retried401'] = true;
        o.extra['fixedBase'] = true;
        o.headers['Authorization'] = 'Bearer $token';
        if (o.data is FormData) o.data = (o.data as FormData).clone();
        return h.resolve(await dio.fetch(o));
      } on DioException catch (e2) {
        return h.next(e2);
      } catch (_) {
        return h.next(e);
      }
    }
    // Server not reachable on this address: try the other one (Tailscale <-> LAN) once.
    if (_isUnreachable(e) && o.extra['triedOther'] != true && servers.all.length > 1) {
      final other = servers.all.firstWhere((s) => s != o.baseUrl, orElse: () => o.baseUrl);
      if (other != o.baseUrl) {
        o.extra['triedOther'] = true;
        o.extra['fixedBase'] = true;
        o.baseUrl = other;
        if (o.data is FormData) o.data = (o.data as FormData).clone();
        try {
          final r = await dio.fetch(o);
          _active = other;
          await store.setActiveServer(other);
          return h.resolve(r);
        } on DioException catch (e2) {
          return h.next(e2);
        }
      }
    }
    h.next(e);
  }

  static bool _isUnreachable(DioException e) =>
      e.response == null &&
      (e.type == DioExceptionType.connectionError || e.type == DioExceptionType.connectionTimeout || e.error is SocketException);

  Future<T> _call<T>(Future<T> Function() f) async {
    try {
      return await f();
    } catch (e) {
      throw ApiError.from(e);
    }
  }

  Options _opts({String? idempotencyKey, bool noAuth = false}) =>
      Options(headers: {'Idempotency-Key': ?idempotencyKey}, extra: {if (noAuth) 'noAuth': true});

  Future<Map<String, dynamic>> _getMap(String path, [Map<String, dynamic>? q]) =>
      _call(() async => (await dio.get<Map<String, dynamic>>(path, queryParameters: q)).data!);
  Future<List<Map<String, dynamic>>> _getList(String path, [Map<String, dynamic>? q]) =>
      _call(() async => ((await dio.get<List<dynamic>>(path, queryParameters: q)).data!).cast<Map<String, dynamic>>());
  Future<Map<String, dynamic>> _post(String path, [Object? body, String? key]) =>
      _call(() async => (await dio.post<Map<String, dynamic>>(path, data: body ?? <String, dynamic>{}, options: _opts(idempotencyKey: key))).data!);

  // ---- auth ----
  /// Mobile login: returns tokens bound to a new device entry (visible and revocable in Settings > Devices).
  Future<TokenResponse> login(String email, String password, String deviceName) => _call(() async {
        final r = await dio.post<Map<String, dynamic>>(ApiPaths.authToken,
            data: {'email': email, 'password': password, 'deviceName': deviceName}, options: _opts(noAuth: true));
        return TokenResponse.fromJson(r.data!);
      });

  Future<void> logout() => _call(() => dio.post<void>(ApiPaths.authLogout));
  Future<User> me() async => User.fromJson(await _getMap(ApiPaths.authMe));
  Future<ClientConfig> clientConfig() async => ClientConfig.fromJson(await _getMap(ApiPaths.clientConfig));
  Future<List<Device>> devices() async => (await _getList(ApiPaths.devices)).map(Device.fromJson).toList();
  Future<void> revokeDevice(String id) => _call(() => dio.delete<void>(ApiPaths.device(id)));

  // ---- raw JSON for cached screens (the cache stores JSON; screens decode with the generated models) ----
  Future<Map<String, dynamic>> getJson(String path, [Map<String, dynamic>? q]) => _getMap(path, q);
  Future<List<Map<String, dynamic>>> getJsonList(String path, [Map<String, dynamic>? q]) => _getList(path, q);

  // ---- writes ----
  Future<Expense> createExpense(ExpenseInput input, {String? key}) async => Expense.fromJson(await _post(ApiPaths.expenseCreate, input.toJson(), key));
  Future<Reminder> reminderDone(int id) async => Reminder.fromJson(await _post(ApiPaths.reminderDone(id)));
  Future<Reminder> snooze(int id, SnoozeInput s) async => Reminder.fromJson(await _post(ApiPaths.reminderSnooze(id), s.toJson()));
  Future<BillScan> startBillScan({String? key}) async => BillScan.fromJson(await _post(ApiPaths.billScans, null, key));
  Future<BillScan> billScan(int id) async => BillScan.fromJson(await _getMap(ApiPaths.billScan(id)));
  Future<Bill> createBill(BillInput input, {String? key}) async => Bill.fromJson(await _post(ApiPaths.billCreate, input.toJson(), key));
  Future<Bill> payBill(int id) async => Bill.fromJson(await _post(ApiPaths.billPay(id)));
  Future<Document> createDocument(DocumentInput input, {String? key}) async => Document.fromJson(await _post(ApiPaths.documentCreate, input.toJson(), key));

  /// Upload a file and link it to a record (entityType "expense", "document", "bill_scan", ...).
  Future<Attachment> upload(String entityType, Object entityId, File file, {String? key, bool private = false}) => _call(() async {
        final form = FormData.fromMap({
          'entityType': entityType,
          'entityId': '$entityId',
          'visibility': private ? 'private' : 'shared',
          'file': await MultipartFile.fromFile(file.path, filename: p.basename(file.path), contentType: _mime(file.path)),
        });
        final r = await dio.post<Map<String, dynamic>>(ApiPaths.attachments, data: form, options: _opts(idempotencyKey: key));
        return Attachment.fromJson(r.data!);
      });

  /// Download a file to [target] (authenticated; files are never public).
  Future<void> download(int attachmentId, String target) => _call(() => dio.download(ApiPaths.attachmentDownload(attachmentId), target));

  static DioMediaType _mime(String path) {
    final ext = p.extension(path).toLowerCase();
    return switch (ext) {
      '.jpg' || '.jpeg' => DioMediaType('image', 'jpeg'),
      '.png' => DioMediaType('image', 'png'),
      '.webp' => DioMediaType('image', 'webp'),
      '.heic' => DioMediaType('image', 'heic'),
      '.pdf' => DioMediaType('application', 'pdf'),
      _ => DioMediaType('application', 'octet-stream'),
    };
  }
}
