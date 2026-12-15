import 'dart:async';

import 'auth_client.dart';
import 'jwt.dart';
import 'token_store.dart';

/// Keeps the session alive: stores what the service issues, renews it one request at a time, and ends it.
class SessionKeeper {
  /// [isRefusal] tells a refused refresh token (the session is over) from an outage (it is not): the app knows its own error types.
  SessionKeeper({required this.auth, required this.store, required this.isRefusal});

  final AuthClient auth;
  final TokenStore store;
  final bool Function(Object error) isRefusal;

  Completer<bool>? _refreshing;

  /// Whether this device holds a session: a live access token, or a refresh token that can mint one. The server stays the authority.
  Future<bool> hasValidSession() async {
    final token = await store.readToken();
    if (token != null && token.isNotEmpty && !isTokenExpired(token)) return true;
    final refresh = await store.readRefreshToken();
    if (refresh != null && refresh.isNotEmpty) return true;
    await store.clear();
    return false;
  }

  /// Stores an answer holding tokens. False when it does not hold both. [username] is shown when the service sends none.
  Future<bool> keep(Map<String, Object?> body, {String? username}) async {
    final tokens = AuthTokens.tryParse(body);
    if (tokens == null) return false;
    await keepTokens(tokens, username: username);
    return true;
  }

  /// Stores tokens just issued, for example by [AuthClient.login]. The number the service shows wins over [username].
  Future<void> keepTokens(AuthTokens tokens, {String? username}) =>
      store.save(token: tokens.access, refreshToken: tokens.refresh, username: tokens.phoneMasked ?? username ?? '');

  /// Renews the access token. True when a new one is stored; false when there is nothing to renew with or the service refused (the
  /// session is over). Anything else, such as being offline, is thrown: it never signs anyone out.
  ///
  /// Refresh tokens are single use and a second use is treated as theft, so concurrent callers share one request.
  Future<bool> refresh() {
    final inFlight = _refreshing;
    if (inFlight != null) return inFlight.future;
    final completer = _refreshing = Completer<bool>();
    _renew().then(completer.complete, onError: completer.completeError).whenComplete(() => _refreshing = null);
    return completer.future;
  }

  Future<bool> _renew() async {
    final refreshToken = await store.readRefreshToken();
    if (refreshToken == null || refreshToken.isEmpty) return false;
    try {
      final tokens = await auth.refresh(refreshToken);
      await store.save(
        token: tokens.access,
        refreshToken: tokens.refresh,
        username: tokens.phoneMasked ?? await store.readUsername() ?? '',
      );
      return true;
    } on UnusableAnswer {
      return false;
    } on Object catch (e) {
      if (isRefusal(e)) return false;
      rethrow;
    }
  }

  /// Revokes on the server when reachable, and always wipes here: offline, the refresh token dies with the local copy anyway.
  Future<void> signOut() async {
    final refreshToken = await store.readRefreshToken();
    if (refreshToken != null && refreshToken.isNotEmpty) {
      try {
        await auth.logout(refreshToken);
      } on Object {
        // Best effort; the wipe below is what matters on this device.
      }
    }
    await store.clear();
  }
}
