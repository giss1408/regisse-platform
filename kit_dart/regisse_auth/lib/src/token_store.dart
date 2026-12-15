/// Where tokens are kept: a keystore in an app, a map in a test. Apps pass their own secure storage, so this package does not depend on
/// any version of the plugin.
abstract interface class KeyValueStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

/// For tests, and for apps that need no persistence.
class MemoryKeyValueStore implements KeyValueStore {
  final Map<String, String> _values = {};

  @override
  Future<String?> read(String key) async => _values[key];

  @override
  Future<void> write(String key, String value) async => _values[key] = value;

  @override
  Future<void> delete(String key) async => _values.remove(key);
}

/// Keeps the access and refresh tokens in [storage], which in an app must be the Android Keystore, never `SharedPreferences` (a plain
/// file that adb backup, root and device-management tools can read).
class TokenStore {
  TokenStore(this._storage);

  final KeyValueStore _storage;

  static const _tokenKey = 'access_token';
  static const _refreshKey = 'refresh_token';
  static const _usernameKey = 'username';

  /// In memory, so a request does not wait for the Keystore (slow on low-end phones).
  String? _cachedToken;
  bool _cacheLoaded = false;

  Future<String?> readToken() async {
    if (_cacheLoaded) return _cachedToken;
    try {
      _cachedToken = await _storage.read(_tokenKey);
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
      return await _storage.read(_refreshKey);
    } on Exception {
      return null;
    }
  }

  /// What the UI shows for the account: the masked phone.
  Future<String?> readUsername() async {
    try {
      return await _storage.read(_usernameKey);
    } on Exception {
      return null;
    }
  }

  /// [refreshToken] is null only when the refresh token did not change.
  Future<void> save({required String token, String? refreshToken, required String username}) async {
    _cachedToken = token;
    _cacheLoaded = true;
    await _storage.write(_tokenKey, token);
    if (refreshToken != null) await _storage.write(_refreshKey, refreshToken);
    await _storage.write(_usernameKey, username);
  }

  /// Wipes the session. Anything an app keeps besides the tokens is its own to decide about.
  Future<void> clear() async {
    _cachedToken = null;
    _cacheLoaded = true;
    try {
      await _storage.delete(_tokenKey);
      await _storage.delete(_refreshKey);
      await _storage.delete(_usernameKey);
    } on Exception {
      // Nothing useful to do; the in-memory cache is already clear.
    }
  }
}
