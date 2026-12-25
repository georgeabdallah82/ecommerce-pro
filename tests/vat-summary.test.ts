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
      lines: [{ description: 'Boxes', quantity: 1, unitPrice: 10000, total: 10000 }], total: 11100, vatBps: 1100, vatAmount: 1100, subtotal: 10000, credited: 0, paid: 0, due: 11100,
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

// Credit notes (docs/credit-notes-2026-12.md).
import { accountPayoutPosting, creditNotePosting } from '@/lib/accounting'
import { creditNoteHtml, type CreditNoteDoc } from '@/lib/credit-note-doc'
import { openItems } from '@/lib/receivables'
describe('credit notes', () => {
  it('in the books: sales and VAT taken back; money given back leaves the till', () => {
    assert.deepEqual(creditNotePosting({ id: 'c', number: 'CN-1', total: 11100, vatAmount: 1100, issuedOn: '2026-12-01' }).lines, [{ account: 'sales', debit: 10000 }, { account: 'tax', debit: 1100 }, { account: 'receivable', credit: 11100 }])
    assert.deepEqual(accountPayoutPosting({ id: 'p', amount: 4000, method: 'CASH', createdAt: '2026-12-01' }).lines, [{ account: 'receivable', debit: 4000 }, { account: 'cash', credit: 4000 }])
    assert.equal(vatSummaryFrom([{ account: 'tax', source: 'credit_note', credit: 0, debit: 1100 }]).collected[0].name, 'Credit notes')
  })
  it('a credit note comes off its own invoice first', () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`)
    const entries = [
      { id: 'a', type: 'CHARGE', amount: 3000, createdAt: at('2026-11-01'), invoiceId: 'A' },
      { id: 'b', type: 'CHARGE', amount: 2000, createdAt: at('2026-12-01'), invoiceId: 'B' },
      { id: 'c', type: 'CREDIT_NOTE', amount: -500, createdAt: at('2026-12-05'), invoiceId: 'B' },
    ]
    const r = openItems(entries, [{ id: 'A', number: 'A', dueOn: '2026-12-01', voidedAt: null }, { id: 'B', number: 'B', dueOn: '2026-12-31', voidedAt: null }], 30, at('2026-12-10'))
    assert.deepEqual(r.allItems.map(i => [i.invoiceId, i.open]), [['A', 3000], ['B', 1500]])
  })
  it('the page: CREDIT NOTE, the invoice it credits, why, and where the money went; typed text is shown, never run', () => {
    const d = { id: 'c', number: 'CN-00003', currency: 'USD', issuedOn: '2026-12-10', reason: 'Two <b>boxes</b> damaged', invoice: { id: 'i', number: 'INV-00042' },
      lines: [{ description: 'Boxes', quantity: 2, unitPrice: 1000, total: 2000 }], total: 2000, vatBps: 0, vatAmount: 0, subtotal: 2000, payoutMethod: 'CASH', payoutAmount: 1500,
      customer: { id: 'u', name: 'A', email: null, phone: null }, shop: { name: 'S', logoUrl: '', address: '', phone: '', taxId: '' } } as CreditNoteDoc
    const h = creditNoteHtml(d)
    for (const want of ['<h1>CREDIT NOTE</h1>', 'CN-00003', 'INV-00042', '<td>Credited</td><td class="num">USD 20.00', 'Reason: Two &lt;b&gt;boxes&lt;/b&gt; damaged', 'USD 15.00 was given back in cash. The rest, USD 5.00, comes off what you owe.'])
      assert.ok(h.includes(want), want)
  })
})
