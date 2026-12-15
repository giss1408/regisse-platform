import 'dart:convert';

/// The claims of a JWT, read without verifying it.
///
/// **This is not a security check.** Only the server validates the signature. What a token says about itself only decides what an app
/// shows or whether it spends a round trip; the server enforces everything.
Map<Object?, Object?>? jwtClaims(String token) {
  final parts = token.split('.');
  if (parts.length != 3) return null;
  try {
    final decoded = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
    return decoded is Map ? decoded : null;
  } on Exception {
    return null;
  }
}

/// The `exp` claim, or null when there is none to read.
DateTime? jwtExpiry(String token) {
  final exp = jwtClaims(token)?['exp'];
  if (exp is! int) return null;
  return DateTime.fromMillisecondsSinceEpoch(exp * 1000, isUtc: true);
}

/// Whether the account still uses a temporary password (`mcp`, set by the auth service). The API refuses such tokens until a new one is
/// chosen.
bool jwtMustChangePassword(String token) => jwtClaims(token)?['mcp'] == true;

/// The session's role, or [fallback] when the token carries none.
String jwtRole(String token, {String fallback = ''}) {
  final role = jwtClaims(token)?['role'];
  return role is String && role.isNotEmpty ? role : fallback;
}

/// Whether a token is past, or within [leeway] of, its expiry. A token with no readable `exp` is treated as usable: the server is the
/// authority, and refusing to send would strand someone whose token might be valid.
bool isTokenExpired(String token, {Duration leeway = const Duration(minutes: 2)}) {
  final expiry = jwtExpiry(token);
  if (expiry == null) return false;
  return DateTime.now().toUtc().add(leeway).isAfter(expiry);
}
