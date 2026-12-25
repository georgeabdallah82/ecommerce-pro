import { db } from '@/lib/prisma'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { clientIp } from '@/lib/request-ip'
import { paymentReturnToken, safeTokenEqual } from '@/lib/payments'
import { isInvoicePaymentRef, settleInvoicePayment } from '@/lib/invoice-online'
import { invoiceViewToken } from '@/lib/invoice-access'

// Relative: the customer comes back on the address they paid from (the URL the Worker sees can name another host).
const seeOther = (path: string) => new Response(null, { status: 303, headers: { Location: path, 'Cache-Control': 'no-store' } })

// Where the card gateway sends the customer back after paying an invoice from its link
// (docs/invoice-online-payment-2026-12.md). Only the gateway's return link carries this server-signed token. The
// gateway is asked what it captured; the customer lands back on their invoice, which says how it went.
export async function GET(req: Request) {
  const url = new URL(req.url)
  const ref = url.searchParams.get('ref')?.trim() || ''
  const token = url.searchParams.get('token')?.trim() || ''
  const resultIndicator = url.searchParams.get('resultIndicator')?.trim() || ''
  if (!isInvoicePaymentRef(ref) || !safeTokenEqual(token, paymentReturnToken(ref))) return seeOther('/')
  const limit = await consumeDurableRateLimit(`invoice-return:${clientIp(req.headers)}:${ref}`, 20, 60_000)
  const p = await db.invoicePayment.findUnique({ where: { gatewayRef: ref }, include: { invoice: { select: { id: true, linkVersion: true } } } })
  if (!p) return seeOther('/')
  // A payment of the whole balance (no invoice) goes back to the customer's account page (docs/balance-payment-2026-12.md).
  const inv = p.invoice
  const back = (status: string) => seeOther(inv ? `/bill/${encodeURIComponent(inv.id)}/${invoiceViewToken(inv.id, inv.linkVersion)}?payment=${status}` : `/account/invoices?payment=${status}#pay-balance`)
  if (!limit.allowed) return back('pending')
  // The gateway's result indicator must match the one it gave when the session was made; otherwise the notification
  // or the hourly check decides.
  if (p.successIndicator && (!resultIndicator || !safeTokenEqual(p.successIndicator, resultIndicator))) return back(p.status === 'paid' ? 'paid' : 'failed')
  try {
    const r = await settleInvoicePayment(ref, 'return')
    return back(r?.status === 'paid' ? 'paid' : r?.status === 'failed' ? 'failed' : 'pending')
  } catch (e) {
    console.error('[invoice-return] could not check the payment', e)
    return back('pending')
  }
}
