import { lbpAmounts } from '@/lib/lbp-invoice'
import { db } from '@/lib/prisma'
import { openItems, termsOf, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { invoiceLink, linkState, quoteLink } from '@/lib/invoice-access'
import { quoteState } from '@/lib/quote-doc'

// What a signed-in customer sees of their account with the shop (docs/customer-account-invoices-2026-12.md): what
// they owe, how much is overdue, their credit, their invoices with the link to view and pay each one, and quotes
// waiting for their answer. Links are the same private links staff send, so a link staff turned off shows no link.
export async function customerAccountView(userId: string, now = new Date()) {
  const [entries, invoices, quotes, account] = await Promise.all([
    db.customerAccountEntry.findMany({ where: { userId }, select: { id: true, type: true, amount: true, createdAt: true, invoiceId: true, orderId: true, currency: true } }),
    db.customerInvoice.findMany({ where: { userId }, orderBy: [{ issuedOn: 'desc' }, { number: 'desc' }], take: 200, select: { id: true, number: true, issuedOn: true, dueOn: true, total: true, vatAmount: true, lbpRate: true, currency: true, voidedAt: true, linkOffAt: true, linkExpiresOn: true, linkVersion: true } }),
    db.customerQuote.findMany({ where: { userId, status: 'OPEN' }, orderBy: { issuedOn: 'desc' }, take: 50, select: { id: true, number: true, total: true, currency: true, issuedOn: true, validUntil: true, status: true, linkVersion: true } }),
    db.customerAccount.findUnique({ where: { userId }, select: { termsDays: true } }),
  ])
  if (!entries.length && !invoices.length && !quotes.length) return null
  const r = openItems(entries as EntryRow[], invoices.map(i => ({ id: i.id, number: i.number, dueOn: i.dueOn, voidedAt: i.voidedAt })) as InvoiceRow[], termsOf(account?.termsDays ?? 30), now)
  const currency = invoices[0]?.currency ?? entries[0]?.currency ?? quotes[0]?.currency ?? 'USD'
  return {
    currency, owed: r.owed, overdue: r.overdue, credit: r.credit,
    invoices: invoices.map(i => {
      const item = r.allItems.find(x => x.invoiceId === i.id)
      const due = i.voidedAt ? 0 : item?.open ?? i.total
      const status = i.voidedAt ? 'cancelled' : due <= 0 ? 'paid' : item && item.overdueDays > 0 ? 'overdue' : 'open'
      return { id: i.id, number: i.number, issuedOn: i.issuedOn.toISOString(), dueOn: i.dueOn.toISOString(), total: i.total, due, status,
        // In pounds (docs/lbp-invoices-2026-12.md): the total as the invoice shows it.
        lbpTotal: i.lbpRate ? lbpAmounts({ rate: i.lbpRate, subtotal: i.total - i.vatAmount, vatAmount: i.vatAmount, credited: 0, paid: 0, due: 0 }).total : null,
        link: linkState(i, now) === 'on' ? invoiceLink(i.id, '', i.linkVersion) : null }
    }),
    quotes: quotes.filter(q => quoteState(q, now) === 'open').map(q => ({ id: q.id, number: q.number, total: q.total, currency: q.currency, validUntil: q.validUntil.toISOString(), link: quoteLink(q.id, '', q.linkVersion) })),
  }
}
