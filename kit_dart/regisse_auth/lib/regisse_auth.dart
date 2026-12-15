/// The client side of the platform sign-in service (`auth`).
///
/// No screens and no wording: each app keeps its own language and flow. This package holds what must be identical everywhere:
/// the calls and their bodies, the token store, what a token says about itself, and the one-at-a-time renewal.
library regisse_auth;

export 'src/auth_client.dart';
export 'src/jwt.dart';
export 'src/phone.dart';
export 'src/session_keeper.dart';
export 'src/token_store.dart';
