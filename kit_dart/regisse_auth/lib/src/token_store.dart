import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Keeps the access and refresh tokens in the Android Keystore, never in `SharedPreferences` (a plain file that adb backup, root and
/// device-management tools can read).
///
/// `encryptedSharedPreferences` backs the store with AES-256-GCM, its key held in the Keystore. It needs API 23+; below that the plugin
/// falls back to the legacy scheme, which is why apps still refuse cloud backup.
class TokenStore {
  TokenStore({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));

  final FlutterSecureStorage _storage;

  static const _tokenKey = 'access_token';
  static const _refreshKey = 'refresh_token';
  static const _usernameKey = 'username';

  /// In memory, so a request does not wait for the Keystore (slow on low-end phones).
  String? _cachedToken;
  bool _cacheLoaded = false;

  Future<String?> readToken() async {
    if (_cacheLoaded) return _cachedToken;
    try {
      _cachedToken = await _storage.read(key: _tokenKey);
    } on Exception {
      // An unreadable entry must not brick the app: treat it as signed out.
      _cachedToken = null;
    }
    _cacheLoaded = true;
    return _cachedToken;
  }

  /// The single-use token that renews the access token. Read rarely, so it is not cached in memory.
  Future<String?> readRefreshToken() async {
    try {
      return await _storage.read(key: _refreshKey);
    } on Exception {
      return null;
    }
  }

  /// What the UI shows for the account: the masked phone.
  Future<String?> readUsername() async {
    try {
      return await _storage.read(key: _usernameKey);
    } on Exception {
      return null;
    }
  }

  /// [refreshToken] is null only when the refresh token did not change.
  Future<void> save({required String token, String? refreshToken, required String username}) async {
    _cachedToken = token;
    _cacheLoaded = true;
    await _storage.write(key: _tokenKey, value: token);
    if (refreshToken != null) await _storage.write(key: _refreshKey, value: refreshToken);
    await _storage.write(key: _usernameKey, value: username);
  }

  /// Wipes the session. Anything an app keeps besides the tokens is its own to decide about.
  Future<void> clear() async {
    _cachedToken = null;
    _cacheLoaded = true;
    try {
      await _storage.delete(key: _tokenKey);
      await _storage.delete(key: _refreshKey);
      await _storage.delete(key: _usernameKey);
    } on Exception {
      // Nothing useful to do; the in-memory cache is already clear.
    }
  }
}
