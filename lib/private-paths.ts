// Pages that belong to one shopper, one order or the staff: a cart, a checkout, an order, an invoice, a receipt, an
// account. Search engines are told not to list them, by robots.txt (app/robots.ts) and by an X-Robots-Tag header on
// every answer (proxy.ts), which also covers a link that was shared and crawled anyway
// (docs/remediation-2026-12.md, P2). Paths are the page's own path, without the /ar prefix.
export const PRIVATE_PAGE_PREFIXES = [
  '/admin', '/admin-login', '/pos', '/api/', '/account', '/cart', '/checkout', '/order/', '/orders/', '/invoice/',
  '/pay-invoice/', '/bill/', '/quote/', '/receipt/', '/refill/', '/driver/', '/review/', '/maintenance', '/theme-editor-preview',
] as const

export function isPrivatePage(pathname: string) {
  return PRIVATE_PAGE_PREFIXES.some(prefix => prefix.endsWith('/') ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`))
}

// What robots.txt lists: each path and its Arabic address. A name without a slash is listed as the page itself ($)
// and what is under it (/), so /cart never also hides a /cartoons page.
export function robotsDisallow() {
  const paths = PRIVATE_PAGE_PREFIXES.flatMap(prefix => prefix.endsWith('/') ? [prefix] : [`${prefix}$`, `${prefix}/`])
  return [...paths, ...paths.filter(p => !p.startsWith('/api/')).map(p => `/ar${p}`)]
}
