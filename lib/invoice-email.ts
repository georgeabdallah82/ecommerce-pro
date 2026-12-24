import { sendEmail } from '@/lib/email'
import { invoiceHtml, type InvoiceDoc } from '@/lib/invoice-doc'
import { invoiceLink, linkState } from '@/lib/invoice-access'

// An invoice by email: the A4 page itself, a plain-text copy, and the customer's link while it is on
// (docs/customer-invoices-print-2026-12.md). Staff's "Email to customer" and repeat invoices
// (lib/repeat-invoices.ts) send the same email. base: the store's public address for the link.
export async function emailInvoice(doc: InvoiceDoc, base: string) {
  if (!doc.customer.email) return { sent: false, skipped: true }
  const text = [`Invoice ${doc.number} from ${doc.shop.name}`, `Date: ${doc.issuedOn}  Due: ${doc.dueOn}`, '', ...doc.lines.map(l => `${l.quantity} x ${l.description}: ${(l.total / 100).toFixed(2)}`), '', ...(doc.vatAmount > 0 ? [`Subtotal: ${doc.currency} ${(doc.subtotal / 100).toFixed(2)}`, `VAT: ${doc.currency} ${(doc.vatAmount / 100).toFixed(2)}`] : []), `Total: ${doc.currency} ${(doc.total / 100).toFixed(2)}`, `Due: ${doc.currency} ${(doc.due / 100).toFixed(2)}`].join('\n')
  const link = base && linkState({ linkOffAt: doc.link.offAt, linkExpiresOn: doc.link.expiresOn }) === 'on' ? invoiceLink(doc.id, base, doc.link.version) : undefined
  return sendEmail(doc.customer.email, `Invoice ${doc.number} from ${doc.shop.name}`, invoiceHtml(doc, link), link ? `${text}\n\nView and pay it online: ${link}` : text)
}
