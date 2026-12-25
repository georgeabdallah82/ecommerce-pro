import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { invoiceHtml, invoiceWhatsapp, type InvoiceDoc } from '@/lib/invoice-doc'

// A customer invoice as a document (docs/customer-invoices-print-2026-12.md).
const doc = (o: Partial<InvoiceDoc> = {}): InvoiceDoc => ({
  id: 'i1', number: 'INV-00012', currency: 'USD', issuedOn: '2026-12-01', dueOn: '2026-12-31', reference: 'PO-77', notes: null, voided: false, voidReason: null, link: { version: 0, offAt: null, expiresOn: null }, lbpRate: null,
  lines: [{ description: 'Tea boxes', quantity: 3, unitPrice: 2000, total: 6000 }, { description: 'Delivery', quantity: 1, unitPrice: 500, total: 500 }],
  total: 6500, vatBps: 0, vatAmount: 0, subtotal: 6500, credited: 0, paid: 0, due: 6500,
  customer: { id: 'u1', name: 'Rana Haddad', email: 'rana@example.com', phone: '03 123 456' },
  shop: { name: 'Yalla Haul', logoUrl: 'https://cdn.example.com/logo.png', address: 'Hamra, Beirut', phone: '01 234 567', taxId: '123456', country: 'Lebanon' },
  ...o,
})

describe('the invoice page', () => {
  it('shows the shop, the customer, the lines, the total and what is due', () => {
    const h = invoiceHtml(doc())
    for (const want of ['<h1>INVOICE</h1>', 'INV-00012', 'Yalla Haul', 'Hamra, Beirut', 'VAT / MOF no. 123456', 'Rana Haddad', 'PO-77', 'Tea boxes', 'USD 60.00', 'USD 65.00', '31 December 2026', 'Please pay USD 65.00 by 31 December 2026, quoting INV-00012'])
      assert.ok(h.includes(want), want)
    assert.match(h, /@page \{ size: A4;/)
  })
  it('part paid, paid and voided say so', () => {
    assert.match(invoiceHtml(doc({ paid: 2000, due: 4500 })), /PART PAID[\s\S]*Paid<\/td><td class="num">&minus;USD 20\.00/)
    const paid = invoiceHtml(doc({ paid: 6500, due: 0 }))
    assert.match(paid, />PAID</)
    assert.doesNotMatch(paid, /Please pay/)
    assert.match(invoiceHtml(doc({ voided: true, voidReason: 'Entered twice', due: 0 })), /status void">VOID: Entered twice/)
  })
  it('anything typed is shown as text, never run', () => {
    const h = invoiceHtml(doc({ lines: [{ description: '<script>alert(1)</script>', quantity: 1, unitPrice: 1, total: 1 }], notes: '"><img src=x onerror=alert(1)>', customer: { id: 'u', name: '<b>x</b>', email: null, phone: null } }))
    assert.doesNotMatch(h, /<script>|<img src=x|<b>x<\/b>/)
    assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  })
  it('the WhatsApp message has the totals, to the customer\'s number', () => {
    const link = decodeURIComponent(invoiceWhatsapp(doc({ paid: 2000, due: 4500 }))!)
    assert.match(link, /^https:\/\/wa\.me\/9613123456\?text=Hello Rana,\nInvoice INV-00012 from Yalla Haul: USD 65\.00, USD 20\.00 paid\.\nUSD 45\.00 is due by 31 December 2026\.$/)
  })
  it('viewing needs receivables.view; emailing needs receivables.manage, at most once in 10 minutes, logged', () => {
    const route = readFileSync('app/api/admin/receivables/invoice/[id]/route.ts', 'utf8')
    assert.match(route, /export async function GET[\s\S]*?requirePermission\('receivables\.view'\)/)
    assert.match(route, /export async function POST[\s\S]*?requirePermission\('receivables\.manage'\)/)
    assert.match(route, /createdAt: \{ gte: new Date\(Date\.now\(\) - 10 \* 60_000\) \}/)
    assert.match(readFileSync('components/admin-invoice-document.tsx', 'utf8'), /sandbox="allow-same-origin allow-modals"/)
  })
})
