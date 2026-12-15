// What the search box holds, as the query `auth` expects: an e-mail (anything with "@") or a phone number without spaces, dots, dashes or
// brackets, with a leading 00 written as +. Empty means nothing to look for.
export function normalizeIdentifier(text) {
  const t = (text || '').trim()
  if (!t) return null
  if (t.includes('@')) return { email: t }
  const digits = t.replace(/[\s.\-()]/g, '')
  return { phone: digits.startsWith('00') ? `+${digits.slice(2)}` : digits }
}
