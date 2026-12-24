import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { vatFor, vatLabel } from '@/lib/receivables'
import { quarterOf, vatCsv, vatSummaryFrom } from '@/lib/vat-summary'
import { billPosting, invoicePosting } from '@/lib/accounting'
import { invoiceHtml, type InvoiceDoc } from '@/lib/invoice-doc'

// VAT on invoices and bills, and the VAT summary (docs/vat-summary-2026-12.md).
describe('VAT on an invoice', () => {
  it('a percentage added to the lines, rounded to the cent; empty is none', () => {
    assert.deepEqual(vatFor(10000, '11'), { vatBps: 1100, vatAmount: 1100 })
    assert.deepEqual(vatFor(999, 11), { vatBps: 1100, vatAmount: 110 })
    assert.deepEqual(vatFor(10000, '5.5'), { vatBps: 550, vatAmount: 550 })
    assert.deepEqual(vatFor(10000, ''), { vatBps: 0, vatAmount: 0 })
    assert.deepEqual(vatFor(10000, null), { vatBps: 0, vatAmount: 0 })
    assert.equal(vatLabel(1100), '11%')
    assert.equal(vatLabel(550), '5.5%')
  })
  it('refused: below 0, above 50, more than two decimals, not a number', () => {
    for (const bad of ['-1', '51', '11.005', 'eleven']) assert.throws(() => vatFor(10000, bad), /VAT must be a percentage from 0 to 50/, bad)
  })
  it('the page shows the subtotal, the VAT and the total', () => {
    const doc = { id: 'i1', number: 'INV-00001', currency: 'USD', issuedOn: '2026-12-01', dueOn: '2026-12-31', reference: null, notes: null, voided: false, voidReason: null, link: { version: 0, offAt: null, expiresOn: null },
      lines: [{ description: 'Boxes', quantity: 1, unitPrice: 10000, total: 10000 }], total: 11100, vatBps: 1100, vatAmount: 1100, subtotal: 10000, paid: 0, due: 11100,
      customer: { id: 'u1', name: 'A', email: null, phone: null }, shop: { name: 'S', logoUrl: '', address: '', phone: '', taxId: '', country: 'Lebanon' } } as InvoiceDoc
    assert.match(invoiceHtml(doc), /<td>Subtotal<\/td><td class="num">USD 100\.00<\/td><\/tr><tr><td>VAT 11%<\/td><td class="num">USD 11\.00<\/td><\/tr><tr><td>Total<\/td><td class="num">USD 111\.00/)
    assert.doesNotMatch(invoiceHtml({ ...doc, vatBps: 0, vatAmount: 0, subtotal: 11100 }), /Subtotal|VAT /)
  })
})

describe('the books', () => {
  it('an invoice\'s VAT goes to Tax collected, not to sales', () => {
    assert.deepEqual(invoicePosting({ id: 'i', number: 'INV-1', total: 11100, vatAmount: 1100, issuedOn: '2026-12-01', voidedAt: null }).lines, [{ account: 'receivable', debit: 11100 }, { account: 'sales', credit: 10000 }, { account: 'tax', credit: 1100 }])
    assert.deepEqual(invoicePosting({ id: 'i', number: 'INV-1', total: 5000, issuedOn: '2026-12-01', voidedAt: null }).lines, [{ account: 'receivable', debit: 5000 }, { account: 'sales', credit: 5000 }])
  })
  it('a bill\'s VAT goes to VAT to reclaim, not to costs or stock', () => {
    assert.deepEqual(billPosting({ id: 'b', number: 'BILL-1', supplierName: 'X', source: 'MANUAL', total: 11100, vatAmount: 1100, issuedOn: '2026-12-01', voidedAt: null }).lines, [{ account: 'supplier_costs', debit: 10000 }, { account: 'vat_input', debit: 1100 }, { account: 'payable', credit: 11100 }])
    assert.deepEqual(billPosting({ id: 'b', number: 'BILL-1', supplierName: 'X', source: 'PURCHASE_ORDER', total: 5000, issuedOn: '2026-12-01', voidedAt: null }).lines, [{ account: 'stock', debit: 5000 }, { account: 'payable', credit: 5000 }])
  })
})

describe('the VAT summary', () => {
  it('collected less refunds, less VAT paid, by where it came from', () => {
    const s = vatSummaryFrom([
      { account: 'tax', source: 'sale', credit: 5500, debit: 0 }, { account: 'tax', source: 'refund', credit: 0, debit: 550 },
      { account: 'tax', source: 'customer_invoice', credit: 1100, debit: 0 }, { account: 'vat_input', source: 'bill', credit: 0, debit: 2200 },
      { account: 'tax', source: 'manual', credit: 0, debit: 0 },
    ])
    assert.deepEqual(s.collected.map(r => [r.name, r.amount]), [['Website and till sales', 5500], ['Refunds', -550], ['Customer invoices', 1100]])
    assert.deepEqual(s.paid.map(r => [r.name, r.amount]), [['Supplier bills', 2200]])
    assert.deepEqual([s.totalCollected, s.totalPaid, s.toPay], [6050, 2200, 3850])
    const csv = vatCsv(s, '2026-10-01', '2026-12-31', 'USD')
    assert.deepEqual(csv[csv.length - 1], ['VAT to pay', '38.50'])
    assert.deepEqual(vatCsv(vatSummaryFrom([{ account: 'vat_input', source: 'bill', credit: 0, debit: 100 }]), 'a', 'b', 'USD').at(-1), ['VAT to reclaim', '1.00'])
  })
  it('the quarter a day is in', () => {
    assert.deepEqual(quarterOf('2026-12-24'), { from: '2026-10-01', to: '2026-12-31', label: 'Q4 2026' })
    assert.deepEqual(quarterOf('2027-02-10'), { from: '2027-01-01', to: '2027-03-31', label: 'Q1 2027' })
    assert.deepEqual(quarterOf('2027-05-01'), { from: '2027-04-01', to: '2027-06-30', label: 'Q2 2027' })
  })
})
