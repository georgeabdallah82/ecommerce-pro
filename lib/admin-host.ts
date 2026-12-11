// The admin can live on its own address, admin.<store domain> (admin.yallahaul.com), so shoppers never see it and
// Cloudflare Zero Trust can guard the whole address. Two stages:
// - The admin address works as soon as it is connected to the Worker in Cloudflare: proxy.ts serves the admin there,
//   sends store pages to the store's own address, and asks search engines not to index anything on it.
// - ADMIN_HOST (wrangler.jsonc vars), set once the admin address is tested: the store's own address then answers
//   /admin with "page not found", and links in alerts and emails point to the admin address.

export const STAFF_VIEW_COOKIE = 'staff_view'

export const hostnameOf = (host: string | null | undefined) => String(host || '').trim().toLowerCase().replace(/:\d+$/, '')

export function configuredAdminHost(): string {
  return hostnameOf(process.env.ADMIN_HOST)
}

// Is this request on the admin address? The configured one, else any admin.<domain>.
export function isAdminHost(host: string | null | undefined): boolean {
  const hostname = hostnameOf(host)
  if (!hostname) return false
  const configured = configuredAdminHost()
  return configured ? hostname === configured : hostname.startsWith('admin.') && hostname.length > 6
}

// admin.yallahaul.com -> yallahaul.com
export function storeHostOf(adminHost: string): string {
  return hostnameOf(adminHost).replace(/^admin\./, '')
}

// Paths the admin address serves itself. Everything else there is a store page and goes to the store's address.
export function servedOnAdminHost(path: string): boolean {
  return /^\/(admin|admin-login|api|_next|theme-editor-preview)(\/|$)/.test(path) || /\.[a-zA-Z0-9]+$/.test(path)
}

// Paths the store's own address hides once ADMIN_HOST is set: they live on the admin address only.
// /api/admin stays: the Android admin app talks to the store's address.
export function hiddenOnStoreHost(path: string): boolean {
  return /^\/(admin|admin-login|theme-editor-preview)(\/|$)/.test(path)
}

// A link into the admin for an alert or an email. Without ADMIN_HOST: `base` + path as before (a relative path stays
// relative when there is no base).
export function adminLink(path: string, base = ''): string {
  const host = configuredAdminHost()
  return host ? `https://${host}${path}` : `${base}${path}`
}
