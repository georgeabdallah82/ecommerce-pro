import { hostnameOf } from '@/lib/admin-host'

// The shop's till lives on its own address, pos.<store domain> (pos.yallahaul.com), like the admin's own address
// (lib/admin-host.ts, docs/till-2026-12.md):
// - The POS address works as soon as it is connected to the Worker in Cloudflare: proxy.ts serves the POS and its
//   sign-in there, sends everything else to the store's own address, and asks search engines not to index it.
// - POS_HOST (wrangler.jsonc vars), set once the POS address is tested: the POS then answers only there; the store's
//   and the admin's addresses answer /pos with "page not found".

export function configuredPosHost(): string {
  return hostnameOf(process.env.POS_HOST)
}

// Is this request on the POS's address? The configured one, else any pos.<domain>.
export function isPosHost(host: string | null | undefined): boolean {
  const hostname = hostnameOf(host)
  if (!hostname) return false
  const configured = configuredPosHost()
  return configured ? hostname === configured : hostname.startsWith('pos.') && hostname.length > 4
}

// pos.yallahaul.com -> yallahaul.com (a port, as in local testing, is kept)
export function storeHostOfPos(posHost: string): string {
  return String(posHost || '').trim().toLowerCase().replace(/^pos\./, '')
}

// Paths the POS address serves itself: the POS and its own sign-in (/pos/login, apart from the admin's), the API and
// Next's files. Everything else there belongs to the store's address.
export function servedOnPosHost(path: string): boolean {
  return /^\/(pos|api|_next)(\/|$)/.test(path) || /\.[a-zA-Z0-9]+$/.test(path)
}
// The POS's own sign-in page.
export const POS_LOGIN_PATH = '/pos/login'

// The POS's screens, hidden everywhere but the POS address once POS_HOST is set.
export function isTillPath(path: string): boolean {
  return /^\/pos(\/|$)/.test(path)
}
