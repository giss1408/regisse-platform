/// The number as the service wants it: no spaces.
String phoneDigits(String phone) => phone.replaceAll(RegExp(r'\s+'), '');

/// "07 •• •• 03 04" from what was typed, the way an account is shown.
String maskPhone(String typed) {
  final d = typed.replaceAll(RegExp(r'\D'), '');
  final ten = d.length > 10 ? d.substring(d.length - 10) : d;
  if (ten.length < 10) return '•• •• ••';
  return '${ten.substring(0, 2)} •• •• ${ten.substring(6, 8)} ${ten.substring(8, 10)}';
}
