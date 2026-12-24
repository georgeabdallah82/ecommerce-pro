import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { weeklyFinance } from '@/lib/weekly-finance'

// The weekly report's "Money and stock" section, and lots at purchase order receipt
// (docs/weekly-finance-alerts-2026-12.md).
describe('money and stock in the weekly report', () => {
  it('lists what needs acting on in red, with amounts, and links each to its screen', () => {
    const f = weeklyFinance({
      currency: 'USD',
      customers: { overdue: 125000, overdueCustomers: 3, over90: 40000 },
      suppliers: { overdue: 0, overdueSuppliers: 0 },
      expiry: { expiredUnits: 4, expiredValue: 1600, soonUnits: 10, soonValue: 2500 },
      budget: { overAccounts: [{ name: 'Running costs', over: 5000 }, { name: 'Petty cash spending', over: 12000 }], through: 'Jan to Dec' },
      bank: { unmatched: 2, reconciledThrough: '2026-11-30' },
    })!
    assert.equal(f.allClear, false)
    const by = Object.fromEntries(f.lines.map(l => [l.label, l]))
    assert.deepEqual([by['Customers late paying'].value, by['Customers late paying'].bad, by['Customers late paying'].path], ['USD 1,250.00 from 3 customers (USD 400.00 over 90 days)', true, '/receivables'])
    assert.deepEqual([by['Supplier bills past due'].value, by['Supplier bills past due'].bad], ['None', false])
    assert.equal(by['Expired stock on the shelf'].value, '4 units, USD 16.00 at cost')
    assert.deepEqual([by['Expiring within 30 days'].value, by['Expiring within 30 days'].bad], ['10 units, USD 25.00 at cost', false])
    assert.equal(by['Over budget (Jan to Dec)'].value, 'Petty cash spending +USD 120.00, Running costs +USD 50.00')
    assert.equal(by['Bank lines to match'].value, '2 lines; reconciled up to 2026-11-30')
  })

  it('parts the shop does not use are left out; with nothing to chase it says so; with nothing at all, no section', () => {
    const f = weeklyFinance({ currency: 'USD', customers: { overdue: 0, overdueCustomers: 0, over90: 0 }, bank: null, budget: null, expiry: null, suppliers: null })!
    assert.deepEqual(f.lines.map(l => l.label), ['Customers late paying'])
    assert.equal(f.allClear, true)
    assert.equal(weeklyFinance({ currency: 'USD' }), null)
  })

  it('more than three accounts over budget are summed up', () => {
    const f = weeklyFinance({ currency: 'USD', budget: { overAccounts: [1, 2, 3, 4, 5].map(n => ({ name: `A${n}`, over: n * 100 })), through: 'Jan to Mar' } })!
    assert.match(f.lines[0].value, /^A5 \+USD 5\.00, A4 \+USD 4\.00, A3 \+USD 3\.00, and 2 more$/)
  })

  it('the Monday report gathers it (each part on its own) and the email shows it, in HTML and plain text', () => {
    assert.match(readFileSync('lib/weekly-report-job.ts', 'utf8'), /weekFinance\(now\)\.catch\(/)
    const server = readFileSync('lib/weekly-finance-server.ts', 'utf8')
    for (const p of ['customers', 'suppliers', 'expiry', 'budget', 'bank']) assert.match(server, new RegExp(`part\\('${p}'`), p)
    const email = readFileSync('lib/email.ts', 'utf8')
    assert.match(email, /Money and stock<\/p>/)
    assert.match(email, /Money and stock: \$\{r\.finance\.allClear/)
  })
})

describe('lots at purchase order receipt', () => {
  const route = readFileSync('app/api/admin/purchase-orders/[id]/route.ts', 'utf8')
  it('a lot code given with what arrives is recorded as a batch in the receipt\'s own transaction', () => {
    assert.match(route, /const lot = suppliedLots\.get\(item\.id\)\s*if \(lot\) \{\s*await tx\.stockBatch\.create\(\{ data: \{ inventoryId, /)
    assert.match(route, /lot: lot\.lot, .*receivedQty: increment, /)
  })
  it('an expiry date must be a real date and come with a lot code', () => {
    assert.match(route, /An expiry date is not a date\./)
    assert.match(route, /Enter the lot code with its expiry date\./)
  })
})
