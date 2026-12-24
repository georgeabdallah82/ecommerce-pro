import { createHmac, timingSafeEqual } from 'node:crypto'
import { isAdminHost, storeHostOf } from '@/lib/admin-host'
import { INVOICE_LINK_PREFIX } from '@/lib/invoice-page-headers'

// The private link a customer gets for one of their invoices (docs/customer-invoices-print-2026-12.md):
// /bill/<invoice id>/<view code>. The view code is an HMAC of the invoice id with the server's secret, so only the
// server can make one, and a code for one invoice opens no other. Same pattern as order links (lib/order-access.ts).
function secret() {
  const raw = process.env.AUTH_SECRET
  if (!raw) throw new Error('AUTH_SECRET is required')
  return raw
}

export function invoiceViewToken(invoiceId: string) {
  return createHmac('sha256', secret()).update(`invoice-view:${invoiceId}`).digest('base64url').slice(0, 32)
}

export function isValidInvoiceViewToken(invoiceId: string, token: string | null | undefined) {
  if (!invoiceId || !token || typeof token !== 'string' || token.length !== 32) return false
  try {
    const expected = Buffer.from(invoiceViewToken(invoiceId))
    const given = Buffer.from(token)
    return expected.length === given.length && timingSafeEqual(expected, given)
  } catch { return false }
}

// The full address to send. base: the store's public address (NEXT_PUBLIC_SITE_URL); empty gives a relative path.
export function invoiceLink(invoiceId: string, base = '') {
  return `${base.replace(/\/$/, '')}${INVOICE_LINK_PREFIX}${encodeURIComponent(invoiceId)}/${invoiceViewToken(invoiceId)}`
}

// The store's public address for the link: NEXT_PUBLIC_SITE_URL, else the address the request came to, with admin.
// taken off (staff work on admin.yallahaul.com; the customer opens yallahaul.com).
export function storeBaseFor(requestUrl: string, siteUrl = process.env.NEXT_PUBLIC_SITE_URL) {
  if (siteUrl) return siteUrl.replace(/\/$/, '')
  const url = new URL(requestUrl)
  const host = isAdminHost(url.hostname) ? `${storeHostOf(url.hostname)}${url.port ? `:${url.port}` : ''}` : url.host
  return `${url.protocol}//${host}`
}
