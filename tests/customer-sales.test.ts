import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { customerKey, customerSales, shareText, WALKIN, type CsOrder } from '@/lib/customer-sales'

const since = new Date('2026-12-01T00:00:00Z')
const at = (d: string) => new Date(`${d}T10:00:00Z`)
const order = (o: Partial<CsOrder>): CsOrder => ({ userId: null, email: '', status: 'DELIVERED', currency: 'USD', grandTotal: 1000, refunded: 0, createdAt: at('2026-12-05'), ...o })
const base = { currency: 'USD', invoices: [], credits: [], people: new Map(), firstEver: new Map(), owes: new Map(), since }

describe('sales by customer', () => {
  it('groups by account, then by checkout email (any case), then walk-in', () => {
    assert.equal(customerKey({ userId: 'u1', email: 'a@b.c' }), 'u:u1')
    assert.equal(customerKey({ userId: null, email: ' A@B.C ' }), 'e:a@b.c')
    assert.equal(customerKey({ userId: null, email: '' }), WALKIN)
    const r = customerSales({ ...base, orders: [order({ email: 'Guest@x.com' }), order({ email: 'guest@x.com', createdAt: at('2026-12-09') }), order({}), order({ userId: 'u1' })], people: new Map([['u1', { name: 'Rana', email: 'rana@x.com', phone: null }]]) })
    const guest = r.rows.find(x => x.key === 'e:guest@x.com')!
    assert.equal(guest.orders, 2)
    assert.equal(guest.kind, 'guest')
    assert.equal(guest.lastOn, '2026-12-09')
    assert.equal(r.rows.find(x => x.key === 'u:u1')!.name, 'Rana')
    assert.equal(r.rows.find(x => x.key === WALKIN)!.kind, 'walkin')
    // A walk-in is many people, not a customer.
    assert.equal(r.totals.customers, 2)
    assert.equal(r.totals.walkin, 1000)
  })

  it('counts orders after refunds; cancelled and fully refunded orders are no sale', () => {
    const r = customerSales({ ...base, orders: [order({ userId: 'u1', grandTotal: 5000, refunded: 1500 }), order({ userId: 'u1', status: 'CANCELLED' }), order({ userId: 'u1', refunded: 1000 })] })
    const u = r.rows[0]
    assert.equal(u.orders, 1)
    assert.equal(u.orderSales, 3500)
    assert.equal(u.avgOrder, 3500)
  })

  it('adds invoices less credit notes; voided invoices and other currencies are left out', () => {
    const r = customerSales({
      ...base,
      orders: [order({ userId: 'u1', grandTotal: 2000 }), order({ userId: 'u1', currency: 'LBP' })],
      invoices: [{ userId: 'u1', currency: 'USD', total: 10000, issuedOn: at('2026-12-10'), voidedAt: null }, { userId: 'u1', currency: 'USD', total: 999, issuedOn: at('2026-12-11'), voidedAt: at('2026-12-12') }, { userId: 'u2', currency: 'USD', total: 3000, issuedOn: at('2026-12-03'), voidedAt: null }],
      credits: [{ userId: 'u1', currency: 'USD', total: 1000, issuedOn: at('2026-12-15') }],
    })
    const u1 = r.rows.find(x => x.userId === 'u1')!
    assert.equal(u1.invoices, 1)
    assert.equal(u1.invoiced, 9000)
    assert.equal(u1.total, 11000)
    assert.equal(u1.lastOn, '2026-12-10')
    assert.equal(r.totals.total, 14000)
    assert.equal(r.totals.otherCurrency, 1)
    // Biggest first, shares add up.
    assert.deepEqual(r.rows.map(x => x.userId), ['u1', 'u2'])
    assert.equal(r.rows.reduce((n, x) => n + x.shareBps, 0), 10000)
  })

  it('a customer whose first sale ever falls in the dates is new; the rest are returning', () => {
    const r = customerSales({
      ...base,
      orders: [order({ userId: 'u1' }), order({ userId: 'u2', grandTotal: 3000 }), order({ email: 'g@x.com', grandTotal: 500 }), order({})],
      firstEver: new Map([['u:u1', at('2026-12-05')], ['u:u2', at('2025-03-01')], ['e:g@x.com', at('2026-12-05')], [WALKIN, at('2026-12-05')]]),
      owes: new Map([['u2', 4200], ['u1', -50]]),
    })
    assert.deepEqual(r.rows.filter(x => x.isNew).map(x => x.key).sort(), ['e:g@x.com', 'u:u1'])
    assert.equal(r.totals.newCustomers, 2)
    assert.equal(r.totals.newSales, 1500)
    assert.equal(r.totals.returningCustomers, 1)
    assert.equal(r.rows.find(x => x.userId === 'u2')!.owes, 4200)
    // Money the store holds for a customer is not "owes".
    assert.equal(r.rows.find(x => x.userId === 'u1')!.owes, 0)
  })

  it('the top 10 share leaves out walk-in sales; shares read as percentages', () => {
    const orders = Array.from({ length: 12 }, (_, i) => order({ userId: `u${i}`, grandTotal: 1000 }))
    const r = customerSales({ ...base, orders: [...orders, order({ grandTotal: 8000 })] })
    assert.equal(r.totals.topTenBps, 5000)
    assert.equal(shareText(5000), '50.0%')
    assert.equal(shareText(12), '0.12%')
    assert.equal(shareText(0), '0.0%')
  })

  it('no sales: an empty report, not a division by zero', () => {
    const r = customerSales({ ...base, orders: [] })
    assert.deepEqual(r.rows, [])
    assert.equal(r.totals.topTenBps, 0)
  })
})
