import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getReceiptSettings } from '@/lib/pos-receipt'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { DOC_CSS } from '@/lib/invoice-doc'
import { vatLabel } from '@/lib/receivables'

// A quote as a document (docs/customer-quotes-2026-12.md): the same A4 page as an invoice (lib/invoice-doc.ts), titled
// QUOTE, with how long the price holds. The customer's copy adds Accept and Decline (plain forms: the page runs no
// scripts).

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const nice = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export type QuoteState = 'open' | 'expired' | 'accepted' | 'declined' | 'cancelled'
// An open quote holds to the end of its last day (UTC).
export function quoteState(q: { status: string; validUntil: Date | string }, now = new Date()): QuoteState {
  if (q.status === 'ACCEPTED') return 'accepted'
  if (q.status === 'DECLINED') return 'declined'
  if (q.status === 'CANCELLED') return 'cancelled'
  return now.getTime() >= new Date(q.validUntil).getTime() + 86_400_000 ? 'expired' : 'open'
}

export async function quoteDocument(id: unknown, now = new Date()) {
  const quote = await db.customerQuote.findUnique({ where: { id: String(id ?? '').slice(0, 40) }, include: { lines: true } })
  if (!quote) throw userError('Quote not found.', 404)
  const [customer, shop, identity, currency, invoice] = await Promise.all([
    db.user.findUnique({ where: { id: quote.userId }, select: { name: true, email: true, phone: true } }),
    getReceiptSettings(), getStoreIdentity(), getStoreCurrency(),
    quote.invoiceId ? db.customerInvoice.findUnique({ where: { id: quote.invoiceId }, select: { id: true, number: true, linkVersion: true } }) : null,
  ])
  return {
    id: quote.id, number: quote.number, currency: quote.currency || currency, state: quoteState(quote, now), linkVersion: quote.linkVersion,
    issuedOn: quote.issuedOn.toISOString().slice(0, 10), validUntil: quote.validUntil.toISOString().slice(0, 10), reference: quote.reference, notes: quote.notes,
    respondedAt: quote.respondedAt?.toISOString() ?? null, declineReason: quote.declineReason, invoice,
    lines: quote.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })), total: quote.total, vatBps: quote.vatBps, vatAmount: quote.vatAmount, subtotal: quote.total - quote.vatAmount,
    customer: { id: quote.userId, name: customer?.name?.trim() || customer?.email || 'Customer', email: customer?.email && !/@phone\.invalid$/i.test(customer.email) ? customer.email : null, phone: customer?.phone ?? null },
    shop: { name: shop.name || identity.name, logoUrl: shop.logoUrl, address: shop.address, phone: shop.phone, taxId: shop.taxId, country: identity.country },
  }
}
export type QuoteDoc = Awaited<ReturnType<typeof quoteDocument>>

const STATUS: Record<QuoteState, string> = { open: '', expired: 'EXPIRED', accepted: 'ACCEPTED', declined: 'DECLINED', cancelled: 'CANCELLED' }

// customer: the customer's copy: the form's address (Accept / Decline post there) and a line saying how it went.
// emailLink: the customer's link, at the foot of the emailed copy.
export function quoteHtml(d: QuoteDoc, customer?: { formUrl?: string | null; notice?: { kind: 'ok' | 'warn'; text: string } | null; invoiceUrl?: string | null }, emailLink?: string) {
  const m = (c: number) => esc(money(c, d.currency))
  const status = STATUS[d.state]
  const actions = customer?.formUrl && d.state === 'open'
    ? `<div class="bar"><span>Valid until <strong>${esc(nice(d.validUntil))}</strong></span><span class="acts">
<form method="post" action="${esc(customer.formUrl)}"><input type="hidden" name="action" value="accept"><button class="pay" type="submit">Accept quote (${m(d.total)})</button></form>
</span></div>
<details class="bar"><summary>Decline this quote</summary><form method="post" action="${esc(customer.formUrl)}" class="decline"><input type="hidden" name="action" value="decline"><label for="reason">Reason (optional)</label><textarea id="reason" name="reason" maxlength="300" rows="2"></textarea><button class="plain" type="submit">Decline</button></form></details>`
    : ''
  const accepted = customer && d.state === 'accepted' && customer.invoiceUrl ? `<div class="bar ok" role="status">Accepted. <a href="${esc(customer.invoiceUrl)}">View your invoice${d.invoice ? ` ${esc(d.invoice.number)}` : ''}</a></div>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`Quote ${d.number}`)}</title>
<style>
${DOC_CSS}
  .acts form { display: inline; margin: 0; }
  button.pay { border: 0; cursor: pointer; font: inherit; }
  details.bar { display: block; }
  details.bar summary { cursor: pointer; font-weight: 600; min-height: 24px; }
  form.decline { display: grid; gap: 8px; margin-top: 10px; }
  form.decline textarea { font: inherit; padding: 8px; border: 1px solid #c7c7c7; border-radius: 8px; }
  button.plain { justify-self: start; font: inherit; padding: 9px 16px; border: 1px solid #121212; background: #fff; border-radius: 10px; cursor: pointer; min-height: 44px; }
  @media print { details.bar { display: none; } }
</style></head><body><div class="page">
${customer?.notice ? `<div class="bar ${customer.notice.kind}" role="status">${esc(customer.notice.text)}</div>` : ''}${accepted}${actions}
<div class="top">
  <div class="shop">${d.shop.logoUrl ? `<img src="${esc(d.shop.logoUrl)}" alt="${esc(d.shop.name)}">` : ''}<strong>${esc(d.shop.name)}</strong><div class="muted">${[d.shop.address, d.shop.phone && `Tel ${d.shop.phone}`, d.shop.taxId && `VAT / MOF no. ${d.shop.taxId}`].filter(Boolean).map(esc).join('<br>')}</div></div>
  <div class="meta"><h1>QUOTE</h1><table><tr><td class="muted">Number</td><td><strong>${esc(d.number)}</strong></td></tr><tr><td class="muted">Date</td><td>${esc(nice(d.issuedOn))}</td></tr><tr><td class="muted">Valid until</td><td><strong>${esc(nice(d.validUntil))}</strong></td></tr>${d.reference ? `<tr><td class="muted">Your ref.</td><td>${esc(d.reference)}</td></tr>` : ''}</table>${status ? `<span class="status${d.state === 'accepted' ? '' : ' void'}">${esc(status)}</span>` : ''}</div>
</div>
<div class="bill"><div class="muted">For</div><strong>${esc(d.customer.name)}</strong><div class="muted">${[d.customer.phone, d.customer.email].filter(Boolean).map(esc).join('<br>')}</div></div>
<table class="lines"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
${d.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="num">${l.quantity}</td><td class="num">${m(l.unitPrice)}</td><td class="num">${m(l.total)}</td></tr>`).join('')}
</tbody></table>
<table class="totals">${d.vatAmount > 0 ? `<tr><td>Subtotal</td><td class="num">${m(d.subtotal)}</td></tr><tr><td>VAT ${esc(vatLabel(d.vatBps))}</td><td class="num">${m(d.vatAmount)}</td></tr>` : ''}<tr class="due"><td>Total</td><td class="num">${m(d.total)}</td></tr></table>
${d.notes ? `<div class="notes">${esc(d.notes)}</div>` : ''}
<div class="foot">This quote holds until ${esc(nice(d.validUntil))}. Accepting it turns it into an invoice for ${m(d.total)}.${emailLink ? `<br><a href="${esc(emailLink)}">View and accept this quote online</a>` : ''}</div>
</div></body></html>`
}

export function quoteWhatsappText(d: QuoteDoc, link?: string) {
  return [`Hello ${d.customer.name.split(/\s+/)[0]},`, `Quote ${d.number} from ${d.shop.name}: ${money(d.total, d.currency)}, valid until ${nice(d.validUntil)}.`, ...(link ? ['', `View and accept it here: ${link}`] : [])].join('\n')
}
