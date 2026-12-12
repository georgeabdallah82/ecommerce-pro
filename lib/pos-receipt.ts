import { db } from '@/lib/prisma'
import { getInvoiceStore } from '@/lib/invoice'
import { getStoreTimezone } from '@/lib/store-timezone'
import { orderViewToken } from '@/lib/order-access'
import { siteUrl } from '@/lib/seo'
import { lbpDue } from '@/lib/pos-math'
import { MONEY_LABEL } from '@/lib/pos-returns-shared'
import { getLbpStep } from '@/lib/pos-fx'
import { internationalPhone } from '@/lib/phone'
import { RECEIPT_DEFAULT_FOOTER, RECEIPT_KEYS, RECEIPT_PAPERS, type ReceiptData, type ReceiptPaper, type ReceiptSettings } from '@/lib/pos-receipt-shared'
export { RECEIPT_DEFAULT_FOOTER, RECEIPT_KEYS, RECEIPT_PAPERS }
export type { ReceiptData, ReceiptPaper, ReceiptSettings }

// Receipts for sales at the till (docs/pos-receipts-2026-12.md). One receipt, built from the order as it was recorded
// (prices, payments, the rate it used), printed on 80 mm or 58 mm thermal paper or A4, shown on the customer's link,
// emailed, or sent on WhatsApp. Reading or printing a receipt never writes a sale.

// The receipt's own settings (Admin > Till > Receipt), each falling back to the store's details.
export async function getReceiptSettings(): Promise<ReceiptSettings> {
  const [store, rows] = await Promise.all([getInvoiceStore(), db.setting.findMany({ where: { key: { in: Object.values(RECEIPT_KEYS) } }, select: { key: true, value: true } })])
  const v = new Map(rows.map(r => [r.key, r.value]))
  const text = (key: string, fallback = '') => { const value = v.get(key); return value === undefined ? fallback : String(value).trim().slice(0, 500) }
  const paper = text(RECEIPT_KEYS.paper, '80') as ReceiptPaper
  return {
    name: text(RECEIPT_KEYS.name) || store.name, logoUrl: store.logoUrl,
    address: text(RECEIPT_KEYS.address) || store.address, phone: text(RECEIPT_KEYS.phone) || store.phone,
    taxId: text(RECEIPT_KEYS.taxId), header: text(RECEIPT_KEYS.header), footer: text(RECEIPT_KEYS.footer, RECEIPT_DEFAULT_FOOTER), policy: text(RECEIPT_KEYS.policy),
    paper: RECEIPT_PAPERS.includes(paper) ? paper : '80',
    showSku: v.get(RECEIPT_KEYS.showSku) !== 'false', showLbpTotal: v.get(RECEIPT_KEYS.showLbpTotal) !== 'false',
  }
}

// A phone shown on a receipt: enough for the customer to recognise it, not enough to copy it. "+961 70 123 456" ->
// "+961 •• ••• 456".
export function maskPhone(phone: string | null | undefined) {
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.length < 4) return ''
  return `${String(phone).trim().startsWith('+') ? '+' : ''}${digits.slice(0, digits.length > 8 ? 3 : 0)}${digits.length > 8 ? ' ' : ''}•• ••• ${digits.slice(-3)}`.trim()
}

// The receipt of a till sale, or null when the order is not one (online orders have invoices, not till receipts).
export async function buildReceipt(where: { id?: string; orderNumber?: string }): Promise<ReceiptData | null> {
  const order = await db.order.findFirst({ where: { ...(where.id ? { id: where.id } : { orderNumber: String(where.orderNumber ?? '') }), channel: 'pos' }, include: { items: true } })
  if (!order) return null
  const giftRows = await db.giftCard.findMany({ where: { id: { in: order.items.map(i => `giftcard-order-${i.id}`) } }, select: { code: true, initialAmount: true } })
  const returnRows = await db.returnRequest.findMany({ where: { orderId: order.id, status: { notIn: ['REJECTED', 'CANCELLED'] } }, orderBy: { createdAt: 'asc' }, include: { items: true } })
  const [settings, timezone, step, cashier, shift] = await Promise.all([
    getReceiptSettings(), getStoreTimezone(), getLbpStep(),
    order.cashierId ? db.user.findUnique({ where: { id: order.cashierId }, select: { name: true, email: true } }) : null,
    order.posShiftId ? db.posShift.findUnique({ where: { id: order.posShiftId }, select: { register: { select: { name: true } } } }) : null,
  ])
  const paid = order.tendersJson ? JSON.parse(order.tendersJson) : { tenders: [] }
  const drawer = paid.drawer ?? { usdIn: paid.cashReceived ?? 0, usdOut: paid.change ?? 0, lbpIn: 0, lbpOut: 0 }
  let address: any = {}
  try { address = JSON.parse(order.shippingAddressJson || '{}') } catch {}
  const customerName = String(address.firstName || '').trim()
  const named = customerName && customerName !== 'Walk-in customer'
  const { paper, ...store } = settings
  return {
    orderId: order.id, number: order.orderNumber, createdAt: order.createdAt.toISOString(), timezone,
    cashier: cashier ? (cashier.name?.trim() || cashier.email.split('@')[0]) : 'Staff', register: shift?.register.name ?? null,
    store, paper,
    items: order.items.map(i => ({ name: i.name, sku: i.sku, quantity: i.quantity, unitPrice: i.unitPrice, total: i.totalPrice })),
    subtotal: order.subtotal, discount: order.discountTotal, total: order.grandTotal, currency: order.currency,
    payments: (paid.tenders ?? []).map((t: { method: string; amount: number; lbp?: number; last4?: string }) => ({ label: (MONEY_LABEL[t.method] ?? t.method) + (t.last4 ? ` ••••${t.last4}` : ''), amount: t.amount, lbp: t.method === 'CASH_LBP' ? t.lbp ?? null : null })),
    received: { usd: drawer.usdIn, lbp: drawer.lbpIn },
    change: { currency: paid.changeCurrency === 'LBP' ? 'LBP' : 'USD', cents: paid.change ?? 0, lbp: paid.changeLbp ?? 0 },
    rate: order.lbpRate ?? null,
    lbpTotal: order.lbpRate && settings.showLbpTotal ? lbpDue(order.grandTotal, order.lbpRate, step) : null,
    customer: named || order.phone ? { name: named ? customerName : '', phone: maskPhone(internationalPhone(order.phone) ? `+${internationalPhone(order.phone)}` : order.phone) } : null,
    refunded: ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus),
    // Returns made on this sale (docs/pos-returns-2026-12.md): what came back, and how the money went back.
    returns: returnRows.map(r => {
      const j = r.refundJson ? JSON.parse(r.refundJson) : null
      const names = new Map(order.items.map(i => [i.id, i.name]))
      return { at: r.createdAt.toISOString(), amount: r.refundAmount, items: r.items.map(x => ({ name: names.get(x.orderItemId) ?? 'Item', quantity: x.quantity })), parts: (j?.parts ?? []).map((p: any) => ({ label: MONEY_LABEL[p.method] ?? p.method, amount: p.amount, lbp: p.method === 'CASH_LBP' ? p.lbp ?? null : null })), exchangeNumber: j?.exchangeOrderNumber ?? null }
    }),
    exchangeFrom: paid.exchange?.fromOrderNumber ?? null,
    giftCards: giftRows.map(g => ({ code: g.code, amount: g.initialAmount })),
    link: receiptLink(order.id, order.orderNumber),
  }
}

// The customer's link to their receipt: the same view code the order pages use (lib/order-access.ts), so nobody can
// open another sale's receipt by changing a number.
export function receiptLink(orderId: string, orderNumber: string) {
  return `${siteUrl().replace(/\/$/, '')}/receipt/${orderId}?t=${orderViewToken(orderNumber)}`
}

// The receipt as plain text, for an email body or a WhatsApp message.
export function receiptText(r: ReceiptData): string {
  const money = (c: number) => `${(c / 100).toFixed(2)} ${r.currency}`
  const lines = [
    r.store.name, `Receipt #${r.number}`, new Date(r.createdAt).toLocaleString('en-GB', { timeZone: r.timezone, dateStyle: 'medium', timeStyle: 'short' }), '',
    ...r.items.map(i => `${i.quantity} x ${i.name}  ${money(i.total)}`), '',
    ...(r.discount ? [`Discount  -${money(r.discount)}`] : []),
    `Total  ${money(r.total)}`,
    ...(r.lbpTotal ? [`(${r.lbpTotal.toLocaleString('en-US')} LBP at ${r.rate!.toLocaleString('en-US')})`] : []),
    ...r.payments.map(p => `${p.label}  ${p.lbp ? `${p.lbp.toLocaleString('en-US')} LBP` : money(p.amount)}`),
    ...(r.change.cents > 0 ? [`Change  ${r.change.currency === 'LBP' ? `${r.change.lbp.toLocaleString('en-US')} LBP` : money(r.change.cents)}`] : []),
    ...(r.exchangeFrom ? [`Exchange for items from receipt #${r.exchangeFrom}`] : []),
    ...r.giftCards.map(g => `Gift card ${g.code}  ${money(g.amount)}`),
    ...r.returns.flatMap(x => ['', `Returned ${new Date(x.at).toLocaleDateString('en-GB', { timeZone: r.timezone })}: ${x.items.map(i => `${i.quantity} x ${i.name}`).join(', ')}`, `Refunded  -${money(x.amount)}`]),
    '', r.store.footer, r.link,
  ]
  return lines.filter((l, i, all) => !(l === '' && all[i - 1] === '')).join('\n')
}

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// The receipt as an email: the same lines as the printed one, in a simple table every mail app shows.
export function receiptEmail(r: ReceiptData) {
  const money = (c: number) => `${(c / 100).toFixed(2)} ${esc(r.currency)}`
  const lbp = (n: number) => `${n.toLocaleString('en-US')} LBP`
  const row = (a: string, b: string, strong = false) => `<tr><td style="padding:4px 0;${strong ? 'font-weight:700;' : ''}">${a}</td><td style="padding:4px 0;text-align:right;${strong ? 'font-weight:700;' : ''}">${b}</td></tr>`
  const when = new Date(r.createdAt).toLocaleString('en-GB', { timeZone: r.timezone, dateStyle: 'medium', timeStyle: 'short' })
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#111">
<h1 style="font-size:20px;margin:0 0 4px">${esc(r.store.name)}</h1>
<p style="margin:0;color:#555">${[r.store.address, r.store.phone && `Tel ${r.store.phone}`, r.store.taxId && `VAT / MOF no. ${r.store.taxId}`].filter(Boolean).map(esc).join('<br>')}</p>
<p style="margin:16px 0 8px"><strong>Receipt #${esc(r.number)}</strong><br>${esc(when)} · ${esc(r.cashier)}</p>
<table style="width:100%;border-collapse:collapse;border-top:1px solid #ddd">${r.items.map(i => row(`${i.quantity} × ${esc(i.name)}`, money(i.total))).join('')}</table>
<table style="width:100%;border-collapse:collapse;border-top:1px solid #ddd;margin-top:8px">
${r.discount ? row('Discount', `−${money(r.discount)}`) : ''}${row('Total', money(r.total), true)}${r.lbpTotal ? row('Total in LBP', lbp(r.lbpTotal)) : ''}
${r.payments.map(p => row(esc(p.label), p.lbp ? lbp(p.lbp) : money(p.amount))).join('')}${r.change.cents > 0 ? row('Change', r.change.currency === 'LBP' ? lbp(r.change.lbp) : money(r.change.cents)) : ''}${r.rate && (r.received.lbp || r.lbpTotal) ? row('Rate', `1 $ = ${lbp(r.rate)}`) : ''}${r.giftCards.map(g => row(`Gift card <strong>${esc(g.code)}</strong>`, money(g.amount))).join('')}
</table>
${r.store.policy ? `<p style="color:#555;font-size:13px">${esc(r.store.policy)}</p>` : ''}
<p style="font-weight:700">${esc(r.store.footer)}</p>
<p><a href="${esc(r.link)}">View or download this receipt</a></p></div>`
  return { subject: `Your receipt #${r.number} from ${r.store.name}`, html, text: receiptText(r) }
}
