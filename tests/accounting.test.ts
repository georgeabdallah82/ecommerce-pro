import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { accountPaymentPosting, balanceSheet, billPosting, cashMovementPosting, delta, entryDate, expensePostings, isBalanced, net, orderPostings, profitAndLoss, shiftClosePosting, supplierPaymentPosting, type Balance, type OrderFacts, type Posting } from '@/lib/accounting'
import { ROLE_PERMISSIONS } from '@/lib/permissions'
import { cleanPermissions } from '@/lib/staff-roles'

// The books, the arithmetic (docs/erp-accounting-2026-12.md).
const order = (o: Partial<OrderFacts>): OrderFacts => ({
  id: 'o1', orderNumber: '1001', channel: null, status: 'DELIVERED', paymentStatus: 'PAID', paymentMethod: 'COD',
  subtotal: 1200, discountTotal: 100, shippingTotal: 300, taxTotal: 0, grandTotal: 1400,
  createdAt: '2026-12-01T10:00:00Z', deliveredAt: '2026-12-03T09:00:00Z', updatedAt: '2026-12-03T09:00:00Z', tendersJson: null,
  items: [{ quantity: 2, unitCost: 400 }], refunds: [], restocks: [], ...o,
})
const doc = (ps: Posting[], suffix: string) => ps.find(p => p.documentKey.endsWith(suffix))!
const lines = (p: Posting) => Object.fromEntries(net(p.lines))

describe('orders', () => {
  it('cash on delivery, delivered: cash in, discount, sales and delivery out, on the delivery day; cost of goods', () => {
    const ps = orderPostings(order({}))
    assert.deepEqual(lines(doc(ps, ':sale')), { cash: 1400, discounts: 100, sales: -1200, delivery: -300 })
    assert.equal(doc(ps, ':sale').date, '2026-12-03')
    assert.deepEqual(lines(doc(ps, ':cogs')), { cogs: 800, stock: -800 })
    assert.equal(doc(ps, ':payment').lines.length, 0)
  })

  it('card paid at checkout, not delivered yet: money in as a customer prepayment, no sale', () => {
    const ps = orderPostings(order({ paymentMethod: 'CARD', status: 'SHIPPED', deliveredAt: null }))
    assert.deepEqual(lines(doc(ps, ':payment')), { card: 1400, prepaid: -1400 })
    assert.equal(doc(ps, ':payment').date, '2026-12-01')
    assert.equal(doc(ps, ':sale').lines.length, 0)
    assert.equal(doc(ps, ':cogs').lines.length, 0)
  })

  it('card paid at checkout, then delivered: the prepayment becomes the sale', () => {
    const ps = orderPostings(order({ paymentMethod: 'CARD' }))
    assert.deepEqual(lines(doc(ps, ':sale')), { prepaid: 1400, discounts: 100, sales: -1200, delivery: -300 })
  })

  it('bank transfer delivered before it is paid: the customer owes; once paid it is in the bank', () => {
    assert.equal(lines(doc(orderPostings(order({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' })), ':sale')).receivable, 1400)
    assert.equal(lines(doc(orderPostings(order({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' })), ':payment')).bank, 1400)
  })

  it('till sale: each way of paying to its own account, on the day of the sale; totals that differ go to rounding', () => {
    const tenders = JSON.stringify({ tenders: [{ method: 'CASH', amount: 1000 }, { method: 'CARD', amount: 300 }, { method: 'ON_ACCOUNT', amount: 100 }] })
    const ps = orderPostings(order({ channel: 'pos', paymentMethod: 'CASH', tendersJson: tenders, deliveredAt: null }))
    assert.deepEqual(lines(doc(ps, ':sale')), { cash: 1000, card: 300, receivable: 100, discounts: 100, sales: -1200, delivery: -300 })
    assert.equal(doc(ps, ':sale').date, '2026-12-01')
    const short = orderPostings(order({ channel: 'pos', tendersJson: JSON.stringify({ tenders: [{ method: 'CASH', amount: 1390 }] }) }))
    assert.deepEqual(lines(doc(short, ':sale')), { cash: 1390, rounding: 10, discounts: 100, sales: -1200, delivery: -300 })
  })

  it('a cancelled order posts nothing (unless it was paid ahead)', () => {
    const ps = orderPostings(order({ status: 'CANCELLED', paymentStatus: 'UNPAID' }))
    assert.ok(ps.every(p => p.lines.length === 0))
  })

  it('refunds: from income once sold, from the prepayment if never delivered; to the card, the wallet, or the till\'s split', () => {
    const sold = orderPostings(order({ paymentMethod: 'CARD', refunds: [{ id: 'r1', amount: 500, provider: 'areeba', rawJson: null, createdAt: '2026-12-05' }] }))
    assert.deepEqual(lines(doc(sold, ':refund:r1')), { refunds: 500, card: -500 })
    const never = orderPostings(order({ paymentMethod: 'CARD', status: 'CANCELLED', refunds: [{ id: 'r2', amount: 1400, provider: 'areeba', rawJson: null, createdAt: '2026-12-02' }] }))
    assert.deepEqual(lines(doc(never, ':refund:r2')), { prepaid: 1400, card: -1400 })
    const wallet = orderPostings(order({ refunds: [{ id: 'r3', amount: 200, provider: 'wallet', rawJson: null, createdAt: '2026-12-05' }] }))
    assert.deepEqual(lines(doc(wallet, ':refund:r3')), { refunds: 200, credit: -200 })
    const till = orderPostings(order({ channel: 'pos', refunds: [{ id: 'r4', amount: 300, provider: 'pos', rawJson: JSON.stringify({ parts: [{ method: 'CASH', amount: 100 }, { method: 'STORE_CREDIT', amount: 200 }] }), createdAt: '2026-12-05' }] }))
    assert.deepEqual(lines(doc(till, ':refund:r4')), { refunds: 300, cash: -100, credit: -200 })
  })

  it('goods returned to stock go back at what they cost', () => {
    assert.deepEqual(lines(doc(orderPostings(order({ restocks: [{ id: 'x', cost: 400, date: '2026-12-06' }] })), ':restock:x')), { stock: 400, cogs: -400 })
  })

  it('every posting of any order balances', () => {
    const methods = ['COD', 'CARD', 'BANK_TRANSFER', 'WALLET', 'CASH']
    const statuses = ['PENDING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED']
    let seed = 7
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let i = 0; i < 400; i++) {
      const subtotal = rnd(50000), discount = rnd(subtotal + 1), ship = rnd(2000), tax = rnd(3000)
      const o = order({ channel: rnd(3) === 0 ? 'pos' : null, paymentMethod: methods[rnd(5)], status: statuses[rnd(5)], paymentStatus: ['PAID', 'UNPAID', 'REFUNDED'][rnd(3)],
        subtotal, discountTotal: discount, shippingTotal: ship, taxTotal: tax, grandTotal: subtotal - discount + ship + tax + (rnd(4) === 0 ? rnd(7) - 3 : 0),
        tendersJson: rnd(2) ? JSON.stringify({ tenders: [{ method: 'CASH', amount: rnd(40000) + 1 }, { method: 'CARD', amount: rnd(9000) + 1 }] }) : null,
        items: [{ quantity: rnd(5) + 1, unitCost: rnd(3) ? rnd(9000) : null }], refunds: rnd(2) ? [{ id: 'r', amount: rnd(5000) + 1, provider: ['pos', 'wallet', 'areeba'][rnd(3)], rawJson: null, createdAt: '2026-12-09' }] : [] })
      for (const p of orderPostings(o)) assert.ok(isBalanced(p.lines), `${p.documentKey} ${JSON.stringify(p.lines)}`)
    }
  })
})

describe('posting only the difference', () => {
  const sale = orderPostings(order({}))[1]
  it('nothing posted yet: all of it; all posted: nothing', () => {
    assert.deepEqual(net(delta(sale.lines, new Map())), net(sale.lines))
    assert.deepEqual(delta(sale.lines, new Map(Object.entries({ cash: 1400, discounts: 100, sales: -1200, delivery: -300 }))), [])
  })
  it('an edited order posts the change; a voided bill reverses what it posted', () => {
    const before = new Map(Object.entries({ cash: 1000, discounts: 100, sales: -800, delivery: -300 }))
    const d = delta(sale.lines, before)
    assert.deepEqual(Object.fromEntries(net(d)), { cash: 400, sales: -400 })
    assert.ok(isBalanced(d))
    const voided = billPosting({ id: 'b', number: 'BILL-1', supplierName: 'Acme', source: 'MANUAL', total: 900, issuedOn: '2026-12-01', voidedAt: '2026-12-10' })
    assert.equal(voided.date, '2026-12-10')
    const reversal = delta(voided.lines, new Map(Object.entries({ supplier_costs: 900, payable: -900 })))
    assert.deepEqual(Object.fromEntries(net(reversal)), { supplier_costs: -900, payable: 900 })
  })
  it('an entry for a closed month is dated today instead', () => {
    assert.deepEqual(entryDate('2026-11-20', new Set(['2026-11']), '2026-12-24'), { date: '2026-12-24', late: true })
    assert.deepEqual(entryDate('2026-12-20', new Set(['2026-11']), '2026-12-24'), { date: '2026-12-20', late: false })
  })
})

describe('everything else the shop records', () => {
  it('supplier bills (stock or other costs) and payments (cash or bank)', () => {
    assert.deepEqual(Object.fromEntries(net(billPosting({ id: 'b', number: 'B', supplierName: 'A', source: 'PURCHASE_ORDER', total: 500, issuedOn: '2026-12-01', voidedAt: null }).lines)), { stock: 500, payable: -500 })
    // A receipt bill with the supplier's VAT: stock at cost, the VAT to reclaim (docs/purchase-vat-2026-12.md).
    assert.deepEqual(Object.fromEntries(net(billPosting({ id: 'b', number: 'B', supplierName: 'A', source: 'PURCHASE_ORDER', total: 1110, vatAmount: 110, issuedOn: '2026-12-01', voidedAt: null }).lines)), { stock: 1000, vat_input: 110, payable: -1110 })
    assert.deepEqual(Object.fromEntries(net(supplierPaymentPosting({ id: 'p', number: 'P', supplierName: 'A', amount: 300, method: 'CHEQUE', paidOn: '2026-12-02', voidedAt: null }).lines)), { payable: 300, bank: -300 })
    assert.deepEqual(Object.fromEntries(net(supplierPaymentPosting({ id: 'p', number: 'P', supplierName: 'A', amount: 300, method: 'CASH', paidOn: '2026-12-02', voidedAt: null }).lines)), { payable: 300, cash: -300 })
  })
  it('a monthly running cost is due each month on its day (the last day in shorter months), up to today or its end', () => {
    const ps = expensePostings({ id: 'e', name: 'Rent', amount: 50000, monthly: true, startsOn: '2026-01-31', endsOn: null }, '2026-04-15')
    assert.deepEqual(ps.map(p => p.date), ['2026-01-31', '2026-02-28', '2026-03-31'])
    assert.equal(expensePostings({ id: 'e', name: 'Rent', amount: 50000, monthly: true, startsOn: '2026-01-10', endsOn: '2026-02-20' }, '2026-12-24').length, 2)
    assert.deepEqual(expensePostings({ id: 'e', name: 'Sign', amount: 900, monthly: false, startsOn: '2026-06-01', endsOn: null }, '2026-12-24').map(p => p.documentKey), ['expense:e:once'])
    assert.equal(expensePostings({ id: 'e', name: 'Later', amount: 900, monthly: false, startsOn: '2027-01-01', endsOn: null }, '2026-12-24').length, 0)
  })
  it('the till\'s drawer: petty cash, bank deposit, owner drawings, closing over and short; customer account payments', () => {
    assert.deepEqual(Object.fromEntries(net(cashMovementPosting({ id: 'c', type: 'PETTY_CASH', amount: 500, reason: 'Water', createdAt: '2026-12-01' }).lines)), { petty_cash: 500, cash: -500 })
    assert.deepEqual(Object.fromEntries(net(cashMovementPosting({ id: 'c', type: 'DEPOSIT', amount: 9000, reason: 'Bank', createdAt: '2026-12-01' }).lines)), { bank: 9000, cash: -9000 })
    assert.deepEqual(Object.fromEntries(net(cashMovementPosting({ id: 'c', type: 'WITHDRAWAL', amount: 100, reason: 'Owner', createdAt: '2026-12-01' }).lines)), { drawings: 100, cash: -100 })
    assert.deepEqual(Object.fromEntries(net(shiftClosePosting({ id: 's', closedAt: '2026-12-01', expectedUsd: 1000, countedUsd: 950 }).lines)), { over_short: 50, cash: -50 })
    assert.equal(shiftClosePosting({ id: 's', closedAt: '2026-12-01', expectedUsd: 1000, countedUsd: 1000 }).lines.length, 0)
    assert.deepEqual(Object.fromEntries(net(accountPaymentPosting({ id: 'a', amount: -700, method: 'CARD', createdAt: '2026-12-01' }).lines)), { card: 700, receivable: -700 })
  })
})

describe('reports', () => {
  const b = (code: string, type: Balance['type'], debit: number, credit: number): Balance => ({ accountId: code, code, name: code, type, debit, credit })
  const all = [b('1000', 'ASSET', 5000, 1000), b('1200', 'ASSET', 3000, 800), b('2000', 'LIABILITY', 500, 3000), b('3000', 'EQUITY', 0, 2500), b('4000', 'INCOME', 0, 2500), b('4100', 'INCOME', 200, 0), b('5000', 'EXPENSE', 800, 0), b('6000', 'EXPENSE', 300, 0)]
  it('profit and loss: income, cost of goods, gross and net profit', () => {
    const p = profitAndLoss(all)
    assert.deepEqual([p.totalIncome, p.cogs, p.grossProfit, p.totalExpenses, p.netProfit], [2300, 800, 1500, 1100, 1200])
  })
  it('balance sheet: has = owes + owner + profit to date', () => {
    const s = balanceSheet(all)
    assert.deepEqual([s.totalAssets, s.totalLiabilities, s.totalEquity, s.balanced], [6200, 2500, 3700, true])
  })
})

describe('who and how', () => {
  it('owner reopens months; admin posts and closes; manager reads; support and editor see nothing; custom roles cannot reopen', () => {
    assert.ok(ROLE_PERMISSIONS.SUPER_ADMIN.includes('accounting.reopen'))
    assert.ok(ROLE_PERMISSIONS.ADMIN.includes('accounting.manage') && !ROLE_PERMISSIONS.ADMIN.includes('accounting.reopen'))
    assert.ok(ROLE_PERMISSIONS.MANAGER.includes('accounting.view') && !ROLE_PERMISSIONS.MANAGER.includes('accounting.manage'))
    for (const r of ['SUPPORT', 'EDITOR'] as const) assert.ok(!ROLE_PERMISSIONS[r].some(p => p.startsWith('accounting.')))
    assert.deepEqual(cleanPermissions(['accounting.view', 'accounting.reopen']), ['accounting.view'])
  })
  it('every change asks to confirm it is you; the database keeps entries balanced, unchanged and out of closed months', () => {
    const route = readFileSync('app/api/admin/books/route.ts', 'utf8')
    for (const a of ['entry', 'reverse', 'close']) assert.match(route, new RegExp(`case '${a}':\\s*\\n\\s*await assertRecentSignIn\\(actor\\)`))
    assert.match(route, /requirePermission\('accounting\.reopen'\)\s*\n\s*await assertRecentSignIn\(owner\)/)
    const sql = readFileSync('prisma/migrations/20261224135549_erp_accounting/migration.sql', 'utf8')
    assert.match(sql, /CREATE CONSTRAINT TRIGGER "JournalLine_balanced" AFTER INSERT ON "JournalLine" DEFERRABLE INITIALLY DEFERRED/)
    assert.match(sql, /BEFORE UPDATE OR DELETE ON "JournalEntry"/)
    for (const t of ['JournalEntry', 'SupplierBill', 'SupplierPayment']) assert.match(sql, new RegExp(`BEFORE INSERT ON "${t}" FOR EACH ROW EXECUTE FUNCTION "refuse_closed_month"`))
    assert.doesNotMatch(sql, /d := CASE TG_TABLE_NAME/, 'one branch per table (a CASE naming another table\'s column fails every insert)')
    assert.match(readFileSync('app/api/internal/daily/route.ts', 'utf8'), /syncBooks\(\{ full: true \}\)/)
  })
})
