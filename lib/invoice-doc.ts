import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getReceiptSettings } from '@/lib/pos-receipt'
import { getStoreCurrency } from '@/lib/store-currency'
import { getStoreIdentity } from '@/lib/store-identity'
import { openItems, termsOf, vatLabel, whatsappLink } from '@/lib/receivables'
import { lbpAmounts, lbpOf, lbpText } from '@/lib/lbp-invoice'

// A customer invoice as a document (docs/customer-invoices-print-2026-12.md): one A4 page with the shop's logo and
// details (the same as the till's receipts: Admin > Till > Receipt), the customer, the lines, what is paid and what is
// still due. One HTML for printing, saving as PDF and the email, so what the customer gets is what was printed.

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const nice = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export async function invoiceDocument(id: unknown) {
  const invoice = await db.customerInvoice.findUnique({ where: { id: String(id ?? '').slice(0, 40) }, include: { lines: true } })
  if (!invoice) throw userError('Invoice not found.', 404)
  const [customer, shop, identity, currency, entries, invoices, account, credited] = await Promise.all([
    db.user.findUnique({ where: { id: invoice.userId }, select: { name: true, email: true, phone: true } }),
    getReceiptSettings(), getStoreIdentity(), getStoreCurrency(),
    db.customerAccountEntry.findMany({ where: { userId: invoice.userId }, select: { id: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true } }),
    db.customerInvoice.findMany({ where: { userId: invoice.userId }, select: { id: true, number: true, dueOn: true, voidedAt: true } }),
    db.customerAccount.findUnique({ where: { userId: invoice.userId }, select: { termsDays: true } }),
    // Credit notes on it (docs/credit-notes-2026-12.md): shown apart from what was paid.
    db.creditNote.aggregate({ where: { invoiceId: invoice.id }, _sum: { total: true } }),
  ])
  const item = openItems(entries, invoices, termsOf(account?.termsDays ?? 30)).allItems.find(i => i.invoiceId === invoice.id)
  const due = invoice.voidedAt ? 0 : item?.open ?? invoice.total
  return {
    id: invoice.id, number: invoice.number, currency: invoice.currency || currency,
    issuedOn: invoice.issuedOn.toISOString().slice(0, 10), dueOn: invoice.dueOn.toISOString().slice(0, 10), reference: invoice.reference, notes: invoice.notes,
    voided: !!invoice.voidedAt, voidReason: invoice.voidReason,
    link: { version: invoice.linkVersion, offAt: invoice.linkOffAt?.toISOString() ?? null, expiresOn: invoice.linkExpiresOn?.toISOString().slice(0, 10) ?? null },
    lines: invoice.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })),
    total: invoice.total, vatBps: invoice.vatBps, vatAmount: invoice.vatAmount, lbpRate: invoice.lbpRate, subtotal: invoice.total - invoice.vatAmount, credited: credited._sum.total ?? 0, paid: invoice.voidedAt ? 0 : Math.max(0, invoice.total - (credited._sum.total ?? 0) - due), due,
    customer: { id: invoice.userId, name: customer?.name?.trim() || customer?.email || 'Customer', email: customer?.email && !/@phone\.invalid$/i.test(customer.email) ? customer.email : null, phone: customer?.phone ?? null },
    shop: { name: shop.name || identity.name, logoUrl: shop.logoUrl, address: shop.address, phone: shop.phone, taxId: shop.taxId, country: identity.country },
  }
}
export type InvoiceDoc = Awaited<ReturnType<typeof invoiceDocument>>

// link: the customer's private copy (lib/invoice-access.ts), shown in the email; the printed page has none.
// customer: the customer's own copy (app/bill): a bar above the invoice with "Pay by card" when it can be paid online,
// and how a payment just made went. Neither is printed.
// transferUrl: "Paid by transfer? Send the receipt" (docs/invoice-transfer-proof-2026-12.md).
export type CustomerBar = { payUrl?: string | null; transferUrl?: string | null; notice?: { kind: 'ok' | 'warn'; text: string } | null }
export function invoiceHtml(d: InvoiceDoc, link?: string, customer?: CustomerBar) {
  const m = (c: number) => esc(money(c, d.currency))
  // An invoice in pounds (docs/lbp-invoices-2026-12.md): line prices in pounds at its fixed rate; totals in both.
  const p = (c: number) => d.lbpRate ? esc(lbpText(lbpOf(c, d.lbpRate))) : m(c)
  const dueText = d.lbpRate ? `${esc(lbpText(lbpAmounts({ rate: d.lbpRate, subtotal: d.subtotal, vatAmount: d.vatAmount, credited: d.credited, paid: d.paid, due: d.due }).due))} (${m(d.due)})` : m(d.due)
  const status = d.voided ? `VOID: ${d.voidReason ?? ''}` : d.due === 0 ? 'PAID' : d.paid > 0 ? 'PART PAID' : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`Invoice ${d.number}`)}</title>
<style>
${DOC_CSS}</style></head><body><div class="page">
${customer?.notice ? `<div class="bar ${customer.notice.kind}" role="status">${esc(customer.notice.text)}</div>` : ''}${customer?.payUrl || customer?.transferUrl ? `<div class="bar"><span>Due: <strong>${dueText}</strong> by ${esc(nice(d.dueOn))}</span><span class="acts">${customer.payUrl ? `<a class="pay" href="${esc(customer.payUrl)}">Pay ${m(d.due)} by card</a>` : ''}${customer.transferUrl ? ` <a class="${customer.payUrl ? 'plainlink' : 'pay'}" href="${esc(customer.transferUrl)}">Paid by transfer? Send the receipt</a>` : ''}</span></div>` : ''}
<div class="top">
  <div class="shop">${d.shop.logoUrl ? `<img src="${esc(d.shop.logoUrl)}" alt="${esc(d.shop.name)}">` : ''}<strong>${esc(d.shop.name)}</strong><div class="muted">${[d.shop.address, d.shop.phone && `Tel ${d.shop.phone}`, d.shop.taxId && `VAT / MOF no. ${d.shop.taxId}`].filter(Boolean).map(esc).join('<br>')}</div></div>
  <div class="meta"><h1>INVOICE</h1><table><tr><td class="muted">Number</td><td><strong>${esc(d.number)}</strong></td></tr><tr><td class="muted">Date</td><td>${esc(nice(d.issuedOn))}</td></tr><tr><td class="muted">Due</td><td><strong>${esc(nice(d.dueOn))}</strong></td></tr>${d.reference ? `<tr><td class="muted">Your order</td><td>${esc(d.reference)}</td></tr>` : ''}</table>${status ? `<span class="status${d.voided ? ' void' : ''}">${esc(status)}</span>` : ''}</div>
</div>
<div class="bill"><div class="muted">Bill to</div><strong>${esc(d.customer.name)}</strong><div class="muted">${[d.customer.phone, d.customer.email].filter(Boolean).map(esc).join('<br>')}</div></div>
<table class="lines"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>
${d.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="num">${l.quantity}</td><td class="num">${p(l.unitPrice)}</td><td class="num">${p(l.total)}</td></tr>`).join('')}
</tbody></table>
${totals(d)}
${d.notes ? `<div class="notes">${esc(d.notes)}</div>` : ''}
<div class="foot">${d.due > 0 ? `Please pay ${dueText} by ${esc(nice(d.dueOn))}, quoting ${esc(d.number)}. ` : ''}Thank you for your business.${link ? `<br><a href="${esc(link)}">View this invoice online</a>` : ''}</div>
</div></body></html>`
}

// The totals table. In pounds: each amount in pounds with the store's currency beside it, and the rate it was fixed at.
function totals(d: InvoiceDoc) {
  const m = (c: number) => esc(money(c, d.currency))
  const status = d.voided ? 'Nothing due' : 'Due'
  if (!d.lbpRate) return `<table class="totals">${d.vatAmount > 0 ? `<tr><td>Subtotal</td><td class="num">${m(d.subtotal)}</td></tr><tr><td>VAT ${esc(vatLabel(d.vatBps))}</td><td class="num">${m(d.vatAmount)}</td></tr>` : ''}<tr><td>Total</td><td class="num">${m(d.total)}</td></tr>${d.credited ? `<tr><td>Credited</td><td class="num">&minus;${m(d.credited)}</td></tr>` : ''}${d.paid ? `<tr><td>Paid</td><td class="num">&minus;${m(d.paid)}</td></tr>` : ''}<tr class="due"><td>${status}</td><td class="num">${m(d.due)}</td></tr></table>`
  const l = lbpAmounts({ rate: d.lbpRate, subtotal: d.subtotal, vatAmount: d.vatAmount, credited: d.credited, paid: d.paid, due: d.due })
  const row = (label: string, lbp: number, cents: number, cls = '', minus = false) => `<tr${cls ? ` class="${cls}"` : ''}><td>${label}</td><td class="num">${minus ? '&minus;' : ''}${esc(lbpText(lbp))}</td><td class="num alt">${minus ? '&minus;' : ''}${m(cents)}</td></tr>`
  return `<table class="totals">${d.vatAmount > 0 ? row('Subtotal', l.subtotal, d.subtotal) + row(`VAT ${esc(vatLabel(d.vatBps))}`, l.vat, d.vatAmount) : ''}${row('Total', l.total, d.total)}${d.credited ? row('Credited', l.credited, d.credited, '', true) : ''}${d.paid ? row('Paid', l.paid, d.paid, '', true) : ''}${row(status, l.due, d.due, 'due')}</table>
<p class="rate muted">Amounts in Lebanese pounds at ${esc(d.lbpRate.toLocaleString('en-US'))} LBP per ${esc(d.currency)}, fixed on ${esc(nice(d.issuedOn))}.</p>`
}

// The A4 page's look, shared with quotes (lib/quote-doc.ts).
export const DOC_CSS = `  @page { size: A4; margin: 16mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #121212; margin: 0; padding: 24px; font-size: 13px; line-height: 1.5; }
  .page { max-width: 760px; margin: 0 auto; }
  .top { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
  .shop img { max-height: 56px; max-width: 220px; display: block; margin-bottom: 8px; }
  .shop strong { font-size: 16px; }
  .muted { color: #555; }
  h1 { font-size: 26px; margin: 0; letter-spacing: .02em; text-align: right; }
  .meta { text-align: right; }
  .meta td { padding: 1px 0 1px 14px; }
  .status { display: inline-block; margin-top: 6px; padding: 3px 10px; border-radius: 999px; font-weight: 700; font-size: 12px; background: #eef7ee; color: #15803d; }
  .status.void { background: #fdecec; color: #b42318; }
  .bill { margin: 28px 0 18px; }
  table.lines { width: 100%; border-collapse: collapse; }
  table.lines th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #555; border-bottom: 2px solid #121212; padding: 8px 6px; }
  table.lines td { border-bottom: 1px solid #e5e5e5; padding: 8px 6px; vertical-align: top; }
  .num, table.lines th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  table.totals { margin: 14px 0 0 auto; border-collapse: collapse; min-width: 280px; }
  table.totals td { padding: 5px 6px; }
  table.totals td.alt { color: #555; font-size: 12px; padding-left: 14px; }
  .rate { text-align: right; font-size: 12px; margin: 6px 0 0; }
  table.totals tr.due td { border-top: 2px solid #121212; font-size: 16px; font-weight: 800; }
  .notes { margin-top: 28px; white-space: pre-wrap; }
  .foot { margin-top: 36px; font-size: 12px; color: #555; border-top: 1px solid #e5e5e5; padding-top: 10px; }
  @media (max-width: 560px) { body { padding: 16px; } h1, .meta { text-align: left; } .meta td { padding: 1px 14px 1px 0; } }
  .bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; border: 1px solid #e5e5e5; border-radius: 12px; padding: 14px 16px; margin-bottom: 24px; }
  .bar.ok { background: #eef7ee; border-color: #b7dfbf; color: #14532d; }
  .bar.warn { background: #fff7e6; border-color: #f3d28b; color: #6b4300; }
  .pay { display: inline-block; background: #121212; color: #fff; text-decoration: none; font-weight: 700; padding: 11px 18px; border-radius: 10px; min-height: 44px; line-height: 22px; }
  .pay:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
  .acts { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; }
  .plainlink { color: #121212; font-weight: 600; min-height: 44px; display: inline-flex; align-items: center; }
  @media print { body { padding: 0; } .bar { display: none; } }
`

// The WhatsApp message to send with it (from the staff member's phone), with the customer's private link when given.
export function invoiceWhatsapp(d: InvoiceDoc, link?: string) {
  const text = [`Hello ${d.customer.name.split(/\s+/)[0]},`, `Invoice ${d.number} from ${d.shop.name}: ${money(d.total, d.currency)}${d.paid ? `, ${money(d.paid, d.currency)} paid` : ''}.`, d.due > 0 ? `${money(d.due, d.currency)} is due by ${nice(d.dueOn)}.` : 'Nothing is due. Thank you!', ...(link ? ['', `View it here: ${link}`] : [])].join('\n')
  return whatsappLink(d.customer.phone, text, d.shop.country)
}
