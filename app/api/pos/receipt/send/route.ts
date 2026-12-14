import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { audit } from '@/lib/audit'
import { json } from '@/lib/utils'
import { userError } from '@/lib/user-error'
import { consumeDurableRateLimit } from '@/lib/rate-limit'
import { sendEmail } from '@/lib/email'
import { buildReceipt, receiptEmail } from '@/lib/pos-receipt'

// Emails a till receipt to the address the customer gives at the counter (lib/pos-receipt.ts). At most 30 receipts an
// hour per cashier, so the POS cannot be used to send mail in bulk.
// Never cached (Phase 10 security sweep).
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(req: Request) {
  try {
    const cashier = await requirePermission('pos.sell')
    const body = await req.json()
    const email = String(body?.email ?? '').trim().toLowerCase().slice(0, 320)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('That email address does not look right.')
    const number = String(body?.number ?? '').trim().replace(/^#/, '')
    const receipt = /^[A-Za-z0-9-]{1,40}$/.test(number) ? await buildReceipt({ orderNumber: number }) : null
    if (!receipt) return json({ error: 'No POS sale has that receipt number.' }, { status: 404, headers: NO_STORE })
    const limit = await consumeDurableRateLimit(`pos-receipt-email:${cashier.id}`, 30, 60 * 60 * 1000, { failClosed: true })
    if (!limit.allowed) throw userError('Too many receipts emailed in the last hour. Try again later.', 429)
    const mail = receiptEmail(receipt)
    const sent: any = await sendEmail(email, mail.subject, mail.html, mail.text)
    // Never "sent" when it was not: not set up, or refused by the mail service.
    if (sent?.skipped) throw userError('Email is not set up for the store yet. Show or print the receipt instead.', 503)
    if (sent && sent.sent === false) throw userError('The email did not go through right away. If the problem is temporary the store tries again within the hour; otherwise check the address.', 502)
    await audit(cashier.id, 'pos.receipt_emailed', 'Order', receipt.orderId, { orderNumber: receipt.number })
    return json({ ok: true }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'The receipt could not be emailed. Please try again.', 400, NO_STORE) }
}
