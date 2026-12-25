import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { agingBucket, allocate, allocateAll, billLinesFromReceipt, daysLate, receiptVat, dueDateFor, readTerms, statement, termsFor, type BillRow, type PaymentRow } from '@/lib/payables'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS } from '@/lib/permissions'
import { PERMISSION_SECTIONS } from '@/lib/permission-groups'

// Supplier payables, the arithmetic (docs/erp-payables-2026-12.md).
const bill = (id: string, total: number, issuedOn: string, dueOn = issuedOn, extra: Partial<BillRow> = {}): BillRow =>
  ({ id, number: `BILL-${id}`, supplierKey: 'acme', supplierName: 'Acme', currency: 'USD', total, issuedOn, dueOn, createdAt: issuedOn, ...extra })
const pay = (id: string, amount: number, paidOn: string, extra: Partial<PaymentRow> = {}): PaymentRow =>
  ({ id, number: `PAY-${id}`, supplierKey: 'acme', supplierName: 'Acme', currency: 'USD', amount, paidOn, createdAt: paidOn, method: 'CASH', ...extra })

describe('what each bill has been paid', () => {
  it('a payment with no bill pays the oldest bills first', () => {
    const { bills, credit } = allocate([bill('b', 5000, '2026-11-10'), bill('a', 3000, '2026-11-01')], [pay('p', 4000, '2026-12-01')])
    assert.deepEqual([bills.get('a')!.paid, bills.get('a')!.status], [3000, 'PAID'])
    assert.deepEqual([bills.get('b')!.paid, bills.get('b')!.open, bills.get('b')!.status], [1000, 4000, 'PART_PAID'])
    assert.equal(credit, 0)
  })

  it('a payment that names a bill pays that one, and what is left pays the oldest', () => {
    const { bills } = allocate([bill('a', 3000, '2026-11-01'), bill('b', 5000, '2026-11-10')], [pay('p', 6000, '2026-12-01', { billId: 'b' })])
    assert.equal(bills.get('b')!.status, 'PAID')
    assert.deepEqual([bills.get('a')!.paid, bills.get('a')!.open], [1000, 2000])
  })

  it('more than everything owed is credit, used by the next bill', () => {
    const before = allocate([bill('a', 3000, '2026-11-01')], [pay('p', 5000, '2026-11-02')])
    assert.equal(before.credit, 2000)
    const later = allocate([bill('a', 3000, '2026-11-01'), bill('b', 2500, '2026-12-01')], [pay('p', 5000, '2026-11-02')])
    assert.deepEqual([later.credit, later.bills.get('b')!.open], [0, 500])
  })

  it('a voided bill counts for nothing and its payment pays the other bills', () => {
    const { bills, credit } = allocate([bill('a', 3000, '2026-11-01', '2026-11-01', { voidedAt: '2026-11-05' }), bill('b', 1000, '2026-11-03')], [pay('p', 3000, '2026-11-02', { billId: 'a' })])
    assert.deepEqual([bills.get('a')!.status, bills.get('a')!.open], ['VOID', 0])
    assert.equal(bills.get('b')!.status, 'PAID')
    assert.equal(credit, 2000)
  })

  it('a voided payment pays nothing', () => {
    const { bills } = allocate([bill('a', 3000, '2026-11-01')], [pay('p', 3000, '2026-11-02', { voidedAt: '2026-11-03' })])
    assert.deepEqual([bills.get('a')!.open, bills.get('a')!.status], [3000, 'OPEN'])
  })

  it('days late are whole days after the due date: a bill due today is not late', () => {
    assert.equal(daysLate('2026-12-24T00:00:00Z', '2026-12-24T23:59:00Z'), 0)
    assert.equal(daysLate('2026-12-23T00:00:00Z', '2026-12-24T00:01:00Z'), 1)
    const { bills } = allocate([bill('a', 3000, '2026-11-01', '2026-11-10')], [], '2026-12-20')
    assert.equal(bills.get('a')!.daysOverdue, 40)
  })
})

describe('totals per supplier and aging', () => {
  it('groups by supplier and currency, most owed first, with aging buckets and the next due date', () => {
    const bills = [
      bill('a', 1000, '2026-12-01', '2026-12-31'),
      bill('b', 2000, '2026-10-01', '2026-10-15'),
      bill('c', 9000, '2026-12-01', '2026-12-10', { supplierKey: 'beta', supplierName: 'Beta' }),
      bill('d', 500, '2026-12-01', '2026-12-10', { currency: 'LBP' }),
    ]
    const { suppliers } = allocateAll(bills, [], '2026-12-24')
    assert.deepEqual(suppliers.map(s => `${s.supplierName}/${s.currency}/${s.owed}`), ['Beta/USD/9000', 'Acme/USD/3000', 'Acme/LBP/500'])
    const acme = suppliers.find(s => s.supplierKey === 'acme' && s.currency === 'USD')!
    assert.deepEqual(acme.aging, { current: 1000, d1_30: 0, d31_60: 0, d61_90: 2000, d90plus: 0 })
    assert.equal(acme.overdue, 2000)
    assert.equal(acme.nextDue, '2026-10-15')
  })

  it('buckets', () => {
    assert.deepEqual([0, 1, 30, 31, 60, 61, 90, 91].map(agingBucket), ['current', 'd1_30', 'd1_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90plus'])
  })
})

describe('terms and due dates', () => {
  it('due date is the issue day plus the terms, capped at a year', () => {
    assert.equal(dueDateFor('2026-12-24T15:00:00Z', 30).toISOString().slice(0, 10), '2027-01-23')
    assert.equal(dueDateFor('2026-12-24', 0).toISOString().slice(0, 10), '2026-12-24')
    assert.equal(dueDateFor('2026-12-24', 9999).toISOString().slice(0, 10), '2027-12-24')
    assert.equal(dueDateFor('2026-12-24', -5).toISOString().slice(0, 10), '2026-12-24')
  })

  it('saved terms are read safely: bad values fall back, supplier names are matched like everywhere else', () => {
    const t = readTerms(JSON.stringify({ default: 45, suppliers: { '  ACME  Ltd ': 15, beta: 'x', gamma: 400 } }))
    assert.equal(t.default, 45)
    assert.equal(termsFor(t, 'acme ltd'), 15)
    assert.equal(termsFor(t, 'beta'), 45)
    assert.equal(termsFor(t, 'gamma'), 45)
    assert.equal(termsFor(t, 'unknown'), 45)
    assert.deepEqual(readTerms('not json'), { default: 30, suppliers: {} })
  })
})

describe('statement', () => {
  it('opening balance, each line with the running balance, voided lines change nothing', () => {
    const bills = [bill('a', 3000, '2026-10-01'), bill('b', 2000, '2026-11-05'), bill('c', 999, '2026-11-06', '2026-11-06', { voidedAt: '2026-11-07', voidReason: 'Typo' })]
    const payments = [pay('p', 1000, '2026-10-20'), pay('q', 2500, '2026-11-10')]
    const s = statement(bills, payments, '2026-11-01', '2026-11-30')
    assert.equal(s.opening, 2000)
    assert.deepEqual(s.lines.map(l => [l.number, l.balance, l.voided]), [['BILL-b', 4000, false], ['BILL-c', 4000, true], ['PAY-q', 1500, false]])
    assert.deepEqual([s.closing, s.billed, s.paid], [1500, 2000, 2500])
  })

  it('a negative closing balance means paid ahead', () => {
    assert.equal(statement([], [pay('p', 700, '2026-11-02')], '2026-11-01', '2026-11-30').closing, -700)
  })
})

describe('bills from a purchase order receipt', () => {
  it('received quantity x unit cost, lines with nothing received are left out', () => {
    assert.deepEqual(billLinesFromReceipt([
      { productId: 'p1', variantId: null, description: 'Cups', quantity: 3, unitCost: 250 },
      { productId: 'p2', variantId: 'v', description: 'Plates', quantity: 0, unitCost: 900 },
    ]).map(l => [l.description, l.total]), [['Cups', 750]])
  })

  it('the purchase order receipt makes the bill inside its own transaction', () => {
    const route = readFileSync('app/api/admin/purchase-orders/[id]/route.ts', 'utf8')
    const tx = route.indexOf('db.$transaction(async tx =>')
    const call = route.indexOf('await billForReceipt(tx,')
    assert.ok(tx > 0 && call > tx, 'billForReceipt runs inside the receipt transaction, with its tx')
  })
})

describe('who may see and pay', () => {
  it('payables permissions exist, are listed for custom roles, and paying is the owner\'s or an admin\'s', () => {
    assert.ok(ALL_PERMISSIONS.includes('payables.view') && ALL_PERMISSIONS.includes('payables.manage'))
    assert.ok(PERMISSION_SECTIONS.some(s => s.areas.some(a => a.view === 'payables.view' && a.manage === 'payables.manage')))
    assert.ok(ROLE_PERMISSIONS.SUPER_ADMIN.includes('payables.manage') && ROLE_PERMISSIONS.ADMIN.includes('payables.manage'))
    assert.ok(ROLE_PERMISSIONS.MANAGER.includes('payables.view') && !ROLE_PERMISSIONS.MANAGER.includes('payables.manage'))
    for (const r of ['SUPPORT', 'EDITOR', 'CUSTOMER'] as const) assert.ok(!ROLE_PERMISSIONS[r].some(p => p.startsWith('payables.')), r)
  })

  it('voiding needs a fresh sign-in confirmation, and every route checks its permission', () => {
    const route = readFileSync('app/api/admin/payables/route.ts', 'utf8')
    assert.match(route, /case 'void-bill':\s*\n\s*await assertRecentSignIn\(actor\)/)
    assert.match(route, /case 'void-payment':\s*\n\s*await assertRecentSignIn\(actor\)/)
    assert.match(route, /requirePermission\('payables\.view'\)/)
    assert.match(route, /requirePermission\('payables\.manage'\)/)
    assert.match(readFileSync('app/api/admin/payables/statement/route.ts', 'utf8'), /requirePermission\('payables\.view'\)/)
  })

  it('the database refuses deleting bills and payments or changing their money', () => {
    const dir = readFileSync('prisma/migrations/20261224132048_erp_payables/migration.sql', 'utf8')
    for (const t of ['SupplierBill', 'SupplierBillLine', 'SupplierPayment']) assert.match(dir, new RegExp(`CREATE TRIGGER "${t}_keep_history" BEFORE UPDATE OR DELETE ON "${t}"`))
    assert.match(dir, /CHECK \("amount" > 0\)/)
    assert.match(dir, /CHECK \("total" > 0\)/)
  })

  it('a delivery\'s VAT is the order\'s rate on what arrived, rounded to the cent', () => {
    assert.equal(receiptVat(1000, 1100), 110)
    assert.equal(receiptVat(999, 1100), 110)
    assert.equal(receiptVat(1000, 0), 0)
    assert.equal(receiptVat(0, 1100), 0)
    assert.equal(receiptVat(1000, 9000), 500)
    assert.equal(receiptVat(1000, 11.5), 0)
  })
})
