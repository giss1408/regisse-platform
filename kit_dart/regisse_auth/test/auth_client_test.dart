import 'package:flutter_test/flutter_test.dart';
import 'package:regisse_auth/regisse_auth.dart';

class Call {
  Call(this.path, this.body, this.bearer);
  final String path;
  final Map<String, Object?> body;
  final String? bearer;
}

void main() {
  late List<Call> calls;
  late Map<String, Object?> reply;
  late AuthClient client;

  setUp(() {
    calls = [];
    reply = {'access_token': 'a', 'refresh_token': 'r'};
    client = AuthClient(
      (path, body, {bearer}) async {
        calls.add(Call(path, body, bearer));
        return reply;
      },
      product: 'fidelia',
      app: 'merchant',
    );
  });

  test('login sends the product and app, digits only, and reads the tokens', () async {
    reply = {'access_token': 'a', 'refresh_token': 'r', 'must_change_password': true, 'phone_masked': '07 •• •• 03 04'};
    final t = await client.login(phone: '07 01 02 03 04', password: 'pw');
    expect(calls.single.path, '/v1/login');
    expect(calls.single.body, {'phone': '0701020304', 'password': 'pw', 'product': 'fidelia', 'app': 'merchant'});
    expect(t.access, 'a');
    expect(t.refresh, 'r');
    expect(t.mustChangePassword, isTrue);
    expect(t.phoneMasked, '07 •• •• 03 04');
  });

  test('an admin login carries the authenticator code', () async {
    await client.login(phone: '1', password: 'pw', totp: '123456');
    expect(calls.single.body['totp'], '123456');
  });

  test('an answer without both tokens is unusable', () async {
    reply = {'access_token': 'a'};
    expect(() => client.login(phone: '1', password: 'pw'), throwsA(isA<UnusableAnswer>()));
  });

  test('refresh and logout send the refresh token', () async {
    await client.refresh('R1');
    await client.logout('R1');
    expect(calls.map((c) => c.path), ['/v1/refresh', '/v1/logout']);
    expect(calls.every((c) => c.body['refresh_token'] == 'R1'), isTrue);
  });

  test('register asks for consent and activate trims the code', () async {
    await client.register(phone: '0701020304', password: 'pw');
    await client.activate(phone: '0701020304', code: '12 34 56');
    expect(calls[0].body, {'phone': '0701020304', 'password': 'pw', 'product': 'fidelia', 'consent': true});
    expect(calls[1].body, {'phone': '0701020304', 'code': '123456'});
  });

  test('password calls use the bearer token', () async {
    await client.changePassword(access: 'AT', current: 'old', next: 'new');
    await client.stepUp(access: 'AT', password: 'p', totp: '111111');
    expect(calls[0].path, '/v1/password/change');
    expect(calls[0].body, {'current_password': 'old', 'new_password': 'new'});
    expect(calls[1].path, '/v1/step-up');
    expect(calls.every((c) => c.bearer == 'AT'), isTrue);
  });

  test('a forgotten password asks by number and product, with no token', () async {
    await client.requestPasswordReset('07 01 02 03 04');
    expect(calls.single.path, '/v1/password/reset-request');
    expect(calls.single.body, {'phone': '0701020304', 'product': 'fidelia'});
    expect(calls.single.bearer, isNull);
  });

  test('a number change asks, then confirms', () async {
    reply = {'new_phone_masked': '05 •• •• 00 11'};
    final masked = await client.requestPhoneChange(access: 'AT', newPhone: '05 00 00 00 11', password: 'pw');
    expect(masked, '05 •• •• 00 11');
    expect(calls.single.body, {'new_phone': '0500000011', 'current_password': 'pw'});
    reply = {'status': 'done', 'phone_masked': '05 •• •• 00 11'};
    final done = await client.confirmPhoneChange(access: 'AT', code: '12 34');
    expect(calls.last.path, '/v1/me/phone/confirm');
    expect(calls.last.body, {'code': '1234'});
    expect(done['status'], 'done');
  });
}
