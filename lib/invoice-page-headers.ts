// The customer's private invoice page (app/bill/[id]/[token], lib/invoice-access.ts). Kept apart from the signing code
// so proxy.ts can use it without pulling node:crypto into the proxy.
export const INVOICE_LINK_PREFIX = '/bill/'

// Headers for the customer's copy: nothing on it runs, it can't be framed, it is never stored by a shared cache or
// listed by a search engine, and the link (the code is in it) is not sent on as a referrer. proxy.ts puts the same CSP
// and referrer policy on these pages in place of the store's own (its headers win over the route's).
export const INVOICE_PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'private, no-store',
}
