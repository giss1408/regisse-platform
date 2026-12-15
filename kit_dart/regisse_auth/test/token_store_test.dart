import 'package:flutter_test/flutter_test.dart';
import 'package:regisse_auth/regisse_auth.dart';

class Broken implements KeyValueStore {
  @override
  Future<String?> read(String key) => throw Exception('keystore unreadable');
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) => throw Exception('keystore unreadable');
}

void main() {
  test('what is saved is read back, and the refresh token is kept when a renewal brings none', () async {
    final store = TokenStore(MemoryKeyValueStore());
    await store.save(token: 'a1', refreshToken: 'r1', username: 'u');
    await store.save(token: 'a2', username: 'u2');
    expect(await store.readToken(), 'a2');
    expect(await store.readRefreshToken(), 'r1');
    expect(await store.readUsername(), 'u2');
  });

  test('clear wipes the session', () async {
    final store = TokenStore(MemoryKeyValueStore());
    await store.save(token: 'a', refreshToken: 'r', username: 'u');
    await store.clear();
    expect(await store.readToken(), isNull);
    expect(await store.readRefreshToken(), isNull);
    expect(await store.readUsername(), isNull);
  });

  test('an unreadable keystore means signed out, never a crash', () async {
    final store = TokenStore(Broken());
    expect(await store.readToken(), isNull);
    expect(await store.readRefreshToken(), isNull);
    expect(await store.readUsername(), isNull);
    await store.clear();
    expect(await store.readToken(), isNull);
  });

  test('the access token is read from storage once, then from memory', () async {
    final backing = MemoryKeyValueStore();
    final store = TokenStore(backing);
    await backing.write('access_token', 'from-disk');
    expect(await store.readToken(), 'from-disk');
    await backing.write('access_token', 'changed-behind-its-back');
    expect(await store.readToken(), 'from-disk');
  });
}
