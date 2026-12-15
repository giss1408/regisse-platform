import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:regisse_auth/regisse_auth.dart';

class Refused implements Exception {}

class Offline implements Exception {}

void main() {
  late TokenStore store;
  late List<String> posts;
  late Object? failWith;
  late Map<String, Object?> reply;
  late SessionKeeper keeper;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    store = TokenStore();
    posts = [];
    failWith = null;
    reply = {'access_token': 'new-a', 'refresh_token': 'new-r', 'phone_masked': '07 •• •• 03 04'};
    keeper = SessionKeeper(
      auth: AuthClient((path, body, {bearer, signedIn = false}) async {
        posts.add(path);
        await Future<void>.delayed(const Duration(milliseconds: 5));
        if (failWith != null) throw failWith!;
        return reply;
      }, product: 'fidelia', app: 'customer'),
      store: store,
      isRefusal: (e) => e is Refused,
    );
  });

  test('two renewals at once make one request: refresh tokens are single use', () async {
    await store.save(token: 'old', refreshToken: 'R', username: 'u');
    final results = await Future.wait([keeper.refresh(), keeper.refresh()]);
    expect(results, [true, true]);
    expect(posts, ['/v1/refresh']);
    expect(await store.readToken(), 'new-a');
    expect(await store.readRefreshToken(), 'new-r');
    expect(await store.readUsername(), '07 •• •• 03 04');
  });

  test('a refused renewal says the session is over, an outage is not a refusal', () async {
    await store.save(token: 'old', refreshToken: 'R', username: 'u');
    failWith = Refused();
    expect(await keeper.refresh(), isFalse);
    failWith = Offline();
    expect(() => keeper.refresh(), throwsA(isA<Offline>()));
    expect(await store.readRefreshToken(), 'R', reason: 'being offline never signs anyone out');
  });

  test('no refresh token means no renewal and no request', () async {
    expect(await keeper.refresh(), isFalse);
    expect(posts, isEmpty);
  });

  test('a session is a live access token or a refresh token, else the store is wiped', () async {
    expect(await keeper.hasValidSession(), isFalse);
    await store.save(token: 'not.a.jwt', refreshToken: null, username: 'u');
    expect(await keeper.hasValidSession(), isTrue);
  });

  test('storing an answer keeps the typed username unless the service sends one', () async {
    reply = {'access_token': 'a', 'refresh_token': 'r'};
    expect(await keeper.keep(reply, username: 'typed'), isTrue);
    expect(await store.readUsername(), 'typed');
    expect(await keeper.keep({'access_token': 'a'}, username: 'x'), isFalse);
  });

  test('sign out revokes on the server and always wipes here, even when the call fails', () async {
    await store.save(token: 'a', refreshToken: 'R', username: 'u');
    failWith = Offline();
    await keeper.signOut();
    expect(posts, ['/v1/logout']);
    expect(await store.readToken(), isNull);
    expect(await store.readRefreshToken(), isNull);
  });

  test('tokens just issued by a sign-in are stored with the number shown', () async {
    await keeper.keepTokens(const AuthTokens(access: 'a', refresh: 'r'), username: '07 •• •• 03 04');
    expect(await store.readToken(), 'a');
    expect(await store.readRefreshToken(), 'r');
    expect(await store.readUsername(), '07 •• •• 03 04');
    await keeper.keepTokens(const AuthTokens(access: 'a2', refresh: 'r2', phoneMasked: 'from service'), username: 'typed');
    expect(await store.readUsername(), 'from service');
  });
}
