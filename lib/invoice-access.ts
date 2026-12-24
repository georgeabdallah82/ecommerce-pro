import { createHmac, timingSafeEqual } from 'node:crypto'
import { isAdminHost, storeHostOf } from '@/lib/admin-host'
import { INVOICE_LINK_PREFIX } from '@/lib/invoice-page-headers'

// The private link a customer gets for one of their invoices (docs/customer-invoices-print-2026-12.md):
// /bill/<invoice id>/<view code>. The view code is an HMAC of the invoice id (and the link's version) with the server's
// secret, so only the server can make one, and a code for one invoice opens no other. Same pattern as order links
// (lib/order-access.ts). "New link" moves the version on by one: the old code then opens nothing.
function secret() {
  const raw = process.env.AUTH_SECRET
  if (!raw) throw new Error('AUTH_SECRET is required')
  return raw
}

// Version 0 is the first link every invoice had, so links already sent keep working.
export function invoiceViewToken(invoiceId: string, version = 0) {
  return createHmac('sha256', secret()).update(version ? `invoice-view:${invoiceId}:v${version}` : `invoice-view:${invoiceId}`).digest('base64url').slice(0, 32)
}

export function isValidInvoiceViewToken(invoiceId: string, token: string | null | undefined, version = 0) {
  if (!invoiceId || !token || typeof token !== 'string' || token.length !== 32) return false
  try {
    const expected = Buffer.from(invoiceViewToken(invoiceId, version))
    const given = Buffer.from(token)
    return expected.length === given.length && timingSafeEqual(expected, given)
  } catch { return false }
}

// The full address to send. base: the store's public address (NEXT_PUBLIC_SITE_URL); empty gives a relative path.
export function invoiceLink(invoiceId: string, base = '', version = 0) {
  return `${base.replace(/\/$/, '')}${INVOICE_LINK_PREFIX}${encodeURIComponent(invoiceId)}/${invoiceViewToken(invoiceId, version)}`
}

// Whether the link opens: staff can turn it off, or give it a last day (it works to the end of that day, UTC).
export type LinkFields = { linkOffAt: Date | string | null; linkExpiresOn: Date | string | null }
export function linkState(i: LinkFields, now = new Date()): 'on' | 'off' | 'expired' {
  if (i.linkOffAt) return 'off'
  if (i.linkExpiresOn && now.getTime() >= new Date(i.linkExpiresOn).getTime() + 86_400_000) return 'expired'
  return 'on'
}

// The store's public address for the link: NEXT_PUBLIC_SITE_URL, else the address the request came to, with admin.
// taken off (staff work on admin.yallahaul.com; the customer opens yallahaul.com).
export function storeBaseFor(requestUrl: string, siteUrl = process.env.NEXT_PUBLIC_SITE_URL) {
  if (siteUrl) return siteUrl.replace(/\/$/, '')
  const url = new URL(requestUrl)
  const host = isAdminHost(url.hostname) ? `${storeHostOf(url.hostname)}${url.port ? `:${url.port}` : ''}` : url.host
  return `${url.protocol}//${host}`
}

// Quotes (docs/customer-quotes-2026-12.md): /quote/<quote id>/<view code>, signed the same way with its own purpose.
export function quoteViewToken(quoteId: string, version = 0) {
  return createHmac('sha256', secret()).update(version ? `quote-view:${quoteId}:v${version}` : `quote-view:${quoteId}`).digest('base64url').slice(0, 32)
}

export function isValidQuoteViewToken(quoteId: string, token: string | null | undefined, version = 0) {
  if (!quoteId || !token || typeof token !== 'string' || token.length !== 32) return false
  try {
    const expected = Buffer.from(quoteViewToken(quoteId, version))
    const given = Buffer.from(token)
    return expected.length === given.length && timingSafeEqual(expected, given)
  } catch { return false }
}

export function quoteLink(quoteId: string, base = '', version = 0) {
  return `${base.replace(/\/$/, '')}/quote/${encodeURIComponent(quoteId)}/${quoteViewToken(quoteId, version)}`
}
