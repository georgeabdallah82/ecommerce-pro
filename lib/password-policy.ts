// One rule for every new password (docs/security-hardening-2026-12.md). Existing passwords keep working; this is
// checked whenever a password is set: sign-up, a reset, a change, or staff creating or resetting an account.
// - Customers: 8 to 128 characters. Staff and the owner: 12 to 128 (their account opens the admin).
// - Never one of the most common passwords (checked without capitals, and with trailing digits or ! removed), the
//   store's name, one character repeated, or the email's own name.

export const MAX_PASSWORD = 128
export const minPassword = (staff: boolean) => (staff ? 12 : 8)

const COMMON = new Set([
  'password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'password1', 'qwerty', 'qwertyuiop', 'azerty', 'asdfgh', 'asdfghjkl', 'zxcvbnm',
  'letmein', 'welcome', 'admin', 'administrator', 'root', 'login', 'master', 'secret', 'changeme', 'default', 'monkey', 'dragon',
  'football', 'baseball', 'sunshine', 'iloveyou', 'princess', 'shadow', 'superman', 'batman', 'trustno1', 'starwars', 'whatever',
  'freedom', 'hello', 'charlie', 'michael', 'jennifer', 'jordan', 'hunter', 'ranger', 'buster', 'soccer', 'hockey', 'killer',
  'lebanon', 'beirut', 'yallahaul', 'yalla', 'haul', 'shop', 'store', 'online', 'customer', 'manager', 'cashier', 'staff',
  'abc', 'abcd', 'abcdef', 'abcdefg', 'abcdefgh', 'aaaaaa', 'qazwsx', 'qwe', 'qweasd', 'zaq1zaq1', '1q2w3e4r', '1qaz2wsx',
])
const SEQUENCES = ['0123456789012345678901234567890', '9876543210987654321098765432109', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm']

export function passwordProblem(password: string, opts: { staff?: boolean; email?: string | null } = {}): string | null {
  const min = minPassword(!!opts.staff)
  if (password.length < min) return `Use at least ${min} characters${opts.staff ? ' for a staff account' : ''}.`
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`
  const lower = password.toLowerCase()
  const core = lower.replace(/[\d!@#$%^&*._-]+$/, '')
  if (COMMON.has(lower) || COMMON.has(core) || /^\d+$/.test(lower) && SEQUENCES.some(s => s.includes(lower))) return 'That password is too common. Choose something harder to guess.'
  if (/^(.)\1+$/.test(password) || SEQUENCES.some(s => s.includes(lower))) return 'That password is too easy to guess. Avoid one character repeated or a run like 12345678.'
  const name = String(opts.email || '').toLowerCase().split('@')[0].replace(/[^a-z0-9]/g, '')
  if (name.length >= 4 && lower.replace(/[^a-z0-9]/g, '').includes(name)) return 'Do not use your email in your password.'
  return null
}
