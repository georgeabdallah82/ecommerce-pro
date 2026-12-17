import dns from 'node:dns/promises'

// Requests the store sends to an address someone typed (webhook endpoints) or chose (the image proxy's listed hosts)
// may only go to the public internet (docs/remediation-2026-12.md). "HTTPS" alone is not enough: a name can point at
// the store's own network, a cloud metadata service or a home router, and a redirect can lead there too.
//   - the URL: https only (webhooks), no user:password, no internal-only names;
//   - every address the name resolves to must be public (DNS checked, not only the name);
//   - checked again right before each request, so a name re-pointed at a private address after it was saved is caught
//     (DNS rebinding); callers never follow redirects.
// On Cloudflare Workers, outbound requests also cannot reach private networks at all; this check is what protects any
// other runtime, and it refuses such endpoints up front so staff see why.

type Lookup = (hostname: string, options: { all: true; verbatim: true }) => Promise<Array<{ address: string; family: number }>>

const INTERNAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/i
const METADATA_NAMES = new Set(['metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'instance-data.ec2.internal'])

function ipv4Parts(address: string): number[] | null {
  const m = address.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every(p => p >= 0 && p <= 255) ? parts : null
}

function blockedIpv4([a, b, c]: number[]) {
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast, reserved and broadcast
}

// Expands an IPv6 address into its eight 16-bit groups (null if it is not one).
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0]
  const tail = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (tail) {
    const v4 = ipv4Parts(tail[1])
    if (!v4) return null
    text = text.slice(0, -tail[1].length) + `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  if (!/^[0-9a-f:]+$/.test(text) || (text.match(/::/g) || []).length > 1) return null
  const [head, rest] = text.includes('::') ? text.split('::') : [text, null]
  const left = head ? head.split(':') : []
  const right = rest ? rest.split(':') : []
  const missing = 8 - left.length - right.length
  if (rest === null ? left.length !== 8 : missing < 0) return null
  const groups = [...left, ...Array(rest === null ? 0 : missing).fill('0'), ...right].map(g => (g === '' ? NaN : parseInt(g, 16)))
  return groups.length === 8 && groups.every(g => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null
}

function blockedIpv6(g: number[]) {
  const allZeroUpTo = (n: number) => g.slice(0, n).every(x => x === 0)
  if (allZeroUpTo(8)) return true // ::
  if (allZeroUpTo(7) && g[7] === 1) return true // ::1
  // IPv4 inside IPv6: ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible), 64:ff9b::a.b.c.d (NAT64).
  const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]
  if (allZeroUpTo(5) && (g[5] === 0xffff || g[5] === 0)) return blockedIpv4(embedded)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return blockedIpv4(embedded)
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link local
  if ((g[0] & 0xffc0) === 0xfec0) return true // fec0::/10 site local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true // documentation
  if (g[0] === 0x2002) { const v4 = [g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff]; if (blockedIpv4(v4)) return true } // 6to4
  return false
}

// True for any address that is not on the public internet.
export function isBlockedAddress(address: string): boolean {
  const v4 = ipv4Parts(address)
  if (v4) return blockedIpv4(v4)
  const v6 = ipv6Groups(address)
  if (v6) return blockedIpv6(v6)
  return true // not an address we can read: refused
}

// A host name or literal address that can be refused without asking DNS.
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!host) return true
  if (METADATA_NAMES.has(host) || INTERNAL_NAMES.test(host)) return true
  if (ipv4Parts(host) || host.includes(':')) return isBlockedAddress(host)
  // Numeric forms browsers and resolvers accept as an IPv4 address (2130706433, 0x7f000001, 127.1).
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+)){0,3}$/i.test(host)) return true
  if (!host.includes('.')) return true // a single-label name only resolves inside a private network
  return false
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string }

// The address itself (no DNS): https (or http when allowed), no credentials, a public-looking host, a usual port.
export function checkOutboundUrl(raw: unknown, options: { allowHttp?: boolean } = {}): UrlCheck {
  let url: URL
  try { url = new URL(String(raw ?? '').trim()) } catch { return { ok: false, reason: 'That is not a valid address.' } }
  if (url.protocol !== 'https:' && !(options.allowHttp && url.protocol === 'http:')) return { ok: false, reason: 'The address must start with https://.' }
  if (url.username || url.password) return { ok: false, reason: 'The address must not contain a user name or password.' }
  if (isBlockedHostname(url.hostname)) return { ok: false, reason: 'The address must be on the public internet, not a private, local or internal one.' }
  if (url.port && !['443', '8443', ...(options.allowHttp ? ['80', '8080'] : [])].includes(url.port)) return { ok: false, reason: 'Use the standard port (443).' }
  return { ok: true, url }
}

// Every address the name resolves to must be public. Throws (with a message for the person) otherwise, or when the
// name does not resolve at all.
export async function assertPublicDestination(url: URL, lookup: Lookup = dns.lookup as unknown as Lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isBlockedHostname(host)) throw new OutboundBlockedError('The address must be on the public internet, not a private, local or internal one.')
  if (ipv4Parts(host) || host.includes(':')) return // a literal public address: nothing to resolve
  let records: Array<{ address: string }>
  try { records = await lookup(host, { all: true, verbatim: true }) } catch { throw new OutboundBlockedError('That address could not be found (DNS).') }
  if (!records.length) throw new OutboundBlockedError('That address could not be found (DNS).')
  if (records.some(r => isBlockedAddress(r.address))) throw new OutboundBlockedError('That address points to a private, local or internal network.')
}

export class OutboundBlockedError extends Error {
  constructor(message: string) { super(message); this.name = 'OutboundBlockedError' }
}
