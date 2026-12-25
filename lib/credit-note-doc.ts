import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getReceiptSettings } from '@/lib/pos-receipt'
import { getStoreIdentity } from '@/lib/store-identity'
import { DOC_CSS } from '@/lib/invoice-doc'
import { vatLabel } from '@/lib/receivables'

// A credit note as a document (docs/credit-notes-2026-12.md): the same A4 page as an invoice, titled CREDIT NOTE,
// naming the invoice it credits and why.
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const nice = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const PAYOUT: Record<string, string> = { CASH: 'in cash', BANK_TRANSFER: 'by bank transfer', CARD: 'to the card' }

export async function creditNoteDocument(id: unknown) {
  const c = await db.creditNote.findUnique({ where: { id: String(id ?? '').slice(0, 40) }, include: { lines: true, invoice: { select: { id: true, number: true } } } })
  if (!c) throw userError('Credit note not found.', 404)
  const [customer, shop, identity] = await Promise.all([db.user.findUnique({ where: { id: c.userId }, select: { name: true, email: true, phone: true } }), getReceiptSettings(), getStoreIdentity()])
  return {
    id: c.id, number: c.number, currency: c.currency, issuedOn: c.issuedOn.toISOString().slice(0, 10), reason: c.reason, invoice: c.invoice,
    lines: c.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })),
    total: c.total, vatBps: c.vatBps, vatAmount: c.vatAmount, subtotal: c.total - c.vatAmount, payoutMethod: c.payoutMethod, payoutAmount: c.payoutAmount,
    customer: { id: c.userId, name: customer?.name?.trim() || customer?.email || 'Customer', email: customer?.email && !/@phone\.invalid$/i.test(customer.email) ? customer.email : null, phone: customer?.phone ?? null },
    shop: { name: shop.name || identity.name, logoUrl: shop.logoUrl, address: shop.address, phone: shop.phone, taxId: shop.taxId },
  }
}
export type CreditNoteDoc = Awaited<ReturnType<typeof creditNoteDocument>>

export function creditNoteHtml(d: CreditNoteDoc) {
  const m = (c: number) => esc(money(c, d.currency))
  const back = d.payoutAmount > 0 ? `${m(d.payoutAmount)} was given back ${esc(PAYOUT[d.payoutMethod ?? ''] ?? '')}.${d.payoutAmount < d.total ? ` The rest, ${m(d.total - d.payoutAmount)}, comes off what you owe.` : ''}` : `${m(d.total)} comes off what you owe us.`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`Credit note ${d.number}`)}</title>
<style>
${DOC_CSS}
</style></head><body><div class="page">
<div class="top">
  <div class="shop">${d.shop.logoUrl ? `<img src="${esc(d.shop.logoUrl)}" alt="${esc(d.shop.name)}">` : ''}<strong>${esc(d.shop.name)}</strong><div class="muted">${[d.shop.address, d.shop.phone && `Tel ${d.shop.phone}`, d.shop.taxId && `VAT / MOF no. ${d.shop.taxId}`].filter(Boolean).map(esc).join('<br>')}</div></div>
  <div class="meta"><h1>CREDIT NOTE</h1><table><tr><td class="muted">Number</td><td><strong>${esc(d.number)}</strong></td></tr><tr><td class="muted">Date</td><td>${esc(nice(d.issuedOn))}</td></tr><tr><td class="muted">For invoice</td><td><strong>${esc(d.invoice.number)}</strong></td></tr></table></div>
</div>
<div class="bill"><div class="muted">For</div><strong>${esc(d.customer.name)}</strong><div class="muted">${[d.customer.phone, d.customer.email].filter(Boolean).map(esc).join('<br>')}</div></div>
<table class="lines"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
${d.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="num">${l.quantity}</td><td class="num">${m(l.unitPrice)}</td><td class="num">${m(l.total)}</td></tr>`).join('')}
</tbody></table>
<table class="totals">${d.vatAmount > 0 ? `<tr><td>Subtotal</td><td class="num">${m(d.subtotal)}</td></tr><tr><td>VAT ${esc(vatLabel(d.vatBps))}</td><td class="num">${m(d.vatAmount)}</td></tr>` : ''}<tr class="due"><td>Credited</td><td class="num">${m(d.total)}</td></tr></table>
<div class="notes">Reason: ${esc(d.reason)}</div>
<div class="foot">${back}</div>
</div></body></html>`
}
