import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/config.dart';

class ApiException implements Exception {
  final String message;
  final int? statusCode;

  ApiException(this.message, [this.statusCode]);

  @override
  String toString() => message;
}

class ApiClient {
  static const String keyAuthToken = 'rp_secure_jwt_token';
  static const Duration defaultTimeout = Duration(seconds: 15);

  final http.Client _httpClient;
  final SharedPreferences? _prefs;
  String? _inMemoryToken;
  void Function()? onUnauthorized;

  ApiClient({
    http.Client? httpClient,
    SharedPreferences? prefs,
    this.onUnauthorized,
  })  : _httpClient = httpClient ?? http.Client(),
        _prefs = prefs;

  Future<SharedPreferences> get _asyncPrefs async =>
      _prefs ?? await SharedPreferences.getInstance();

  Future<void> setToken(String? token) async {
    _inMemoryToken = token;
    final p = await _asyncPrefs;
    if (token != null && token.isNotEmpty) {
      await p.setString(keyAuthToken, token);
    } else {
      await p.remove(keyAuthToken);
    }
  }

  Future<String?> getToken() async {
    if (_inMemoryToken != null) return _inMemoryToken;
    final p = await _asyncPrefs;
    _inMemoryToken = p.getString(keyAuthToken);
    return _inMemoryToken;
  }

  Future<void> clearToken() async {
    await setToken(null);
  }

  Uri _buildUri(String path, [Map<String, dynamic>? queryParams]) {
    final base = AppConfig.baseUrl.replaceAll(RegExp(r'/+$'), '');
    final cleanPath = path.startsWith('/') ? path : '/$path';
    final fullUrl = '$base$cleanPath';

    if (queryParams != null && queryParams.isNotEmpty) {
      final sanitizedParams = <String, String>{};
      queryParams.forEach((key, value) {
        if (value != null) {
          sanitizedParams[key] = value.toString();
        }
      });
      return Uri.parse(fullUrl).replace(queryParameters: sanitizedParams);
    }
    return Uri.parse(fullUrl);
  }

  Future<Map<String, String>> _buildHeaders({bool skipAuth = false}) async {
    final headers = <String, String>{
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    };

    if (!skipAuth) {
      final token = await getToken();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }
    return headers;
  }

  dynamic _processResponse(http.Response response) {
    if (response.statusCode == 401) {
      clearToken();
      onUnauthorized?.call();
      throw ApiException('Session expired. Please sign in again.', 401);
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (response.statusCode == 204 || response.body.isEmpty) {
        return null;
      }
      return jsonDecode(utf8.decode(response.bodyBytes));
    }

    // Parse error detail from backend
    String errorMessage = 'Request failed (${response.statusCode})';
    try {
      final body = jsonDecode(utf8.decode(response.bodyBytes));
      if (body is Map && body['detail'] != null) {
        if (body['detail'] is String) {
          errorMessage = body['detail'];
        } else if (body['detail'] is List) {
          errorMessage = (body['detail'] as List)
              .map((d) => d is Map ? (d['msg'] ?? jsonEncode(d)) : d.toString())
              .join(', ');
        }
      } else if (body is Map && body['message'] != null) {
        errorMessage = body['message'].toString();
      }
    } catch (_) {}

    throw ApiException(errorMessage, response.statusCode);
  }

  Future<dynamic> get(String path, {Map<String, dynamic>? queryParams, bool skipAuth = false}) async {
    try {
      final uri = _buildUri(path, queryParams);
      final headers = await _buildHeaders(skipAuth: skipAuth);
      final response = await _httpClient.get(uri, headers: headers).timeout(defaultTimeout);
      return _processResponse(response);
    } on TimeoutException {
      throw ApiException('Connection timed out. Please check your network.', 408);
    }
  }

  Future<dynamic> post(String path, {dynamic body, bool skipAuth = false}) async {
    try {
      final uri = _buildUri(path);
      final headers = await _buildHeaders(skipAuth: skipAuth);
      final response = await _httpClient
          .post(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(defaultTimeout);
      return _processResponse(response);
    } on TimeoutException {
      throw ApiException('Connection timed out. Please check your network.', 408);
    }
  }

  Future<dynamic> put(String path, {dynamic body, bool skipAuth = false}) async {
    try {
      final uri = _buildUri(path);
      final headers = await _buildHeaders(skipAuth: skipAuth);
      final response = await _httpClient
          .put(
            uri,
            headers: headers,
            body: body != null ? jsonEncode(body) : null,
          )
          .timeout(defaultTimeout);
      return _processResponse(response);
    } on TimeoutException {
      throw ApiException('Connection timed out. Please check your network.', 408);
    }
  }

  Future<dynamic> delete(String path, {bool skipAuth = false}) async {
    try {
      final uri = _buildUri(path);
      final headers = await _buildHeaders(skipAuth: skipAuth);
      final response = await _httpClient.delete(uri, headers: headers).timeout(defaultTimeout);
      return _processResponse(response);
    } on TimeoutException {
      throw ApiException('Connection timed out. Please check your network.', 408);
    }
  }
}
