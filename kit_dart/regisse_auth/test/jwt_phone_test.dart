import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:regisse_auth/regisse_auth.dart';

String token(Map<String, Object?> claims) {
  String part(Object o) => base64Url.encode(utf8.encode(jsonEncode(o))).replaceAll('=', '');
  return '${part({'alg': 'EdDSA'})}.${part(claims)}.sig';
}

void main() {
  group('jwt claims', () {
    test('expiry is read, and an unreadable token has none', () {
      final exp = DateTime.utc(2030, 1, 1).millisecondsSinceEpoch ~/ 1000;
      expect(jwtExpiry(token({'exp': exp})), DateTime.utc(2030, 1, 1));
      expect(jwtExpiry('nonsense'), isNull);
      expect(jwtExpiry(token({'exp': 'soon'})), isNull);
    });

    test('a token inside the leeway counts as expired, one with no exp is usable', () {
      final soon = DateTime.now().toUtc().add(const Duration(seconds: 30)).millisecondsSinceEpoch ~/ 1000;
      final later = DateTime.now().toUtc().add(const Duration(hours: 1)).millisecondsSinceEpoch ~/ 1000;
      expect(isTokenExpired(token({'exp': soon})), isTrue);
      expect(isTokenExpired(token({'exp': later})), isFalse);
      expect(isTokenExpired(token({})), isFalse);
    });

    test('the temporary-password claim is mcp', () {
      expect(jwtMustChangePassword(token({'mcp': true})), isTrue);
      expect(jwtMustChangePassword(token({'mcp': false})), isFalse);
      expect(jwtMustChangePassword(token({'pc': true})), isFalse);
    });

    test('the role comes from the token, else the fallback', () {
      expect(jwtRole(token({'role': 'cashier'})), 'cashier');
      expect(jwtRole(token({})), '');
      expect(jwtRole(token({}), fallback: 'merchant'), 'merchant');
    });
  });

  group('phone', () {
    test('spaces go, other characters stay', () => expect(phoneDigits('07 01 02 03 04'), '0701020304'));

    test('masks a ten digit number the way accounts are shown', () {
      expect(maskPhone('0701020304'), '07 •• •• 03 04');
      expect(maskPhone('+2250701020304'), '07 •• •• 03 04');
      expect(maskPhone('123'), '•• •• ••');
    });
  });
}
