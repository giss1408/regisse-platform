import 'phone.dart';

/// How a call reaches the service: path, JSON body, and who is calling. Returns the JSON object answered. Errors are the app's own:
/// whatever it throws passes through untouched, so each app keeps its error types and wording.
///
/// [signedIn] marks a call made as the signed-in person. A transport that holds the session itself adds the token; one that is handed
/// the token finds it in [bearer].
typedef Post = Future<Map<String, Object?>> Function(String path, Map<String, Object?> body, {String? bearer, bool signedIn});

/// The service sent an answer without the tokens it must carry.
class UnusableAnswer implements Exception {
  const UnusableAnswer();
  @override
  String toString() => 'UnusableAnswer';
}

/// A session issued by the service.
class AuthTokens {
  const AuthTokens({required this.access, required this.refresh, this.mustChangePassword = false, this.phoneMasked, this.role, this.raw = const {}});

  final String access;
  final String refresh;

  /// Signed in with a temporary password: the API refuses these tokens until a new one is chosen.
  final bool mustChangePassword;

  /// The account as the service shows it, when it says.
  final String? phoneMasked;

  /// The role the session was opened with, when the service says.
  final String? role;

  /// The whole answer, for what an app reads beyond the tokens.
  final Map<String, Object?> raw;

  /// Null when the answer lacks either token.
  static AuthTokens? tryParse(Map<String, Object?> body) {
    final access = body['access_token'];
    final refresh = body['refresh_token'];
    if (access is! String || access.isEmpty || refresh is! String || refresh.isEmpty) return null;
    return AuthTokens(
      access: access,
      refresh: refresh,
      mustChangePassword: body['must_change_password'] == true,
      phoneMasked: body['phone_masked'] as String?,
      role: body['role'] as String?,
      raw: body,
    );
  }
}

/// The calls an app makes to the sign-in service, with the bodies the service expects. Nothing about languages or screens.
class AuthClient {
  AuthClient(this._post, {required this.product, required this.app});

  final Post _post;

  /// The product's name at the service (`fidelia`, `scolaris`...).
  final String product;

  /// The app within the product (`customer`, `merchant`, `admin`...).
  final String app;

  AuthTokens _tokens(Map<String, Object?> body) => AuthTokens.tryParse(body) ?? (throw const UnusableAnswer());

  /// Signs in with a [phone] (people) or an [email] (back-office accounts), and [totp] for roles that use an authenticator.
  Future<AuthTokens> login({String? phone, String? email, required String password, String? totp}) async {
    if (phone == null && email == null) throw ArgumentError('a phone or an email is needed');
    return _tokens(await _post('/v1/login', {
      if (phone != null) 'phone': phoneDigits(phone),
      if (email != null) 'email': email.trim(),
      'password': password,
      'product': product,
      'app': app,
      if (totp != null) 'totp': totp,
    }));
  }

  Future<AuthTokens> refresh(String refreshToken) async => _tokens(await _post('/v1/refresh', {'refresh_token': refreshToken}));

  /// [access] is sent along when the app has it; the service revokes by the refresh token either way.
  Future<void> logout(String refreshToken, {String? access}) async {
    await _post('/v1/logout', {'refresh_token': refreshToken}, bearer: access);
  }

  /// Creates a pending account: nobody signs in until the WhatsApp code is typed ([activate]).
  Future<void> register({required String phone, required String password, String? name}) async {
    await _post('/v1/register', {
      'phone': phoneDigits(phone),
      'password': password,
      if (name != null) 'display_name': name.trim(),
      'product': product,
      'consent': true,
    });
  }

  Future<void> activate({required String phone, required String code, String? password}) async {
    await _post('/v1/activate', {
      'phone': phoneDigits(phone),
      'code': code.replaceAll(RegExp(r'\s+'), ''),
      if (password != null) 'password': password,
    });
  }

  /// "Forgotten password": the team sends a temporary one on WhatsApp. Returns the service's answer (it never says whether the number has
  /// an account).
  Future<Map<String, Object?>> requestPasswordReset(String phone) =>
      _post('/v1/password/reset-request', {'phone': phoneDigits(phone), 'product': product});

  Future<void> changePassword({String? access, required String current, required String next}) async {
    await _post('/v1/password/change', {'current_password': current, 'new_password': next}, bearer: access, signedIn: true);
  }

  /// A fresh password and, for roles that have one, authenticator code: the answer holds a new access token.
  Future<Map<String, Object?>> stepUp({String? access, required String password, String? totp}) =>
      _post('/v1/step-up', {'password': password, if (totp != null) 'totp': totp}, bearer: access, signedIn: true);

  /// Asks for a code on the new number. Returns the masked new number.
  Future<String> requestPhoneChange({String? access, required String newPhone, required String password}) async {
    final body = await _post('/v1/me/phone/request', {'new_phone': phoneDigits(newPhone), 'current_password': password},
        bearer: access, signedIn: true);
    return body['new_phone_masked'] as String? ?? newPhone;
  }

  /// Confirms with the code sent to the new number. The answer says `scheduled` (with `effective_at`) or `done` (with `phone_masked`).
  Future<Map<String, Object?>> confirmPhoneChange({String? access, required String code}) =>
      _post('/v1/me/phone/confirm', {'code': code.replaceAll(RegExp(r'\s+'), '')}, bearer: access, signedIn: true);
}
