import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { centsOfLbp, lbpAmounts, lbpOf, lbpText } from '@/lib/lbp-invoice'
import { invoiceHtml, type InvoiceDoc } from '@/lib/invoice-doc'

const doc = (o: Partial<InvoiceDoc> = {}): InvoiceDoc => ({
  id: 'i1', number: 'INV-00031', currency: 'USD', issuedOn: '2026-12-26', dueOn: '2027-01-25', reference: null, notes: null, voided: false, voidReason: null, link: { version: 0, offAt: null, expiresOn: null }, lbpRate: 89_500,
  lines: [{ description: 'Tea', quantity: 3, unitPrice: 1999, total: 5997 }], total: 6657, vatBps: 1100, vatAmount: 660, subtotal: 5997, credited: 0, paid: 0, due: 6657,
  customer: { id: 'u1', name: 'Rana', email: null, phone: null }, shop: { name: 'Shop', logoUrl: '', address: '', phone: '', taxId: '', country: 'lebanon' },
  ...o,
}) as InvoiceDoc

describe('invoices in pounds', () => {
  it('turns cents to pounds and back without losing a cent at real rates', () => {
    assert.equal(lbpOf(1250, 89_500), 1_118_750)
    assert.equal(lbpText(1_118_750), 'LBP 1,118,750')
    for (const rate of [1_507, 15_000, 89_500, 100_000]) for (const cents of [1, 99, 1250, 6657, 123_456_789]) assert.equal(centsOfLbp(lbpOf(cents, rate), rate), cents, `${cents} at ${rate}`)
  })

  it('the pounds total is the sum of the parts shown, and is what is due before any payment', () => {
    const a = lbpAmounts({ rate: 89_500, subtotal: 5997, vatAmount: 660, credited: 0, paid: 0, due: 6657 })
    assert.equal(a.total, a.subtotal + a.vat)
    assert.equal(a.due, a.total)
    assert.equal(centsOfLbp(a.total, 89_500), 6657)
    const later = lbpAmounts({ rate: 89_500, subtotal: 5997, vatAmount: 660, credited: 0, paid: 657, due: 6000 })
    assert.equal(later.due, lbpOf(6000, 89_500))
  })

  it('the page shows pounds with dollars beside them and the fixed rate; an ordinary invoice is unchanged', () => {
    const html = invoiceHtml(doc())
    assert.ok(html.includes('LBP 1,789,105'), 'line price in pounds')
    assert.match(html, /Amounts in Lebanese pounds at 89,500 LBP per USD, fixed on 26 December 2026/)
    assert.ok(html.includes('USD 66.57'))
    const plain = invoiceHtml(doc({ lbpRate: null }))
    assert.ok(!plain.includes('LBP'))
    assert.ok(plain.includes('USD 19.99'))
  })
})
