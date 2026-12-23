import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// On-account sales (lib/pos-accounts.ts, docs/pos-on-account-2026-12.md) on a real PostgreSQL:
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
// Everything here makes its own rows (ACC-<stamp>) and removes them afterwards.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `ACC-${Date.now()}`
const T = 'acc-test-terminal-1', T2 = 'acc-test-terminal-2'
let db: any, pos: typeof import('@/lib/pos'), shifts: typeof import('@/lib/pos-shift'), returns: typeof import('@/lib/pos-returns'), approvals: typeof import('@/lib/pos-approval'), auth: typeof import('@/lib/auth'), acc: typeof import('@/lib/pos-accounts'), history: typeof import('@/lib/pos-history'), tz: typeof import('@/lib/admin-datetime'), storeTz: typeof import('@/lib/store-timezone')
let productId = '', registerId = '', register2 = '', shiftId = '', cashier: any, cashier2: any, manager: any, customer: any, walkIn: any
let n = 0
const LIMITS = { canDiscount: true, discountLimit: null }
const ref = () => `${stamp}-${++n}`
const sale = (tenders: any[], extra: object = {}, who: any = cashier, terminalId = T) => pos.createPosSale(who, { clientRef: ref(), terminalId, expectedTotal: tenders.reduce((s, t) => s + t.amount, 0), lines: [{ productId, quantity: tenders.reduce((s, t) => s + t.amount, 0) / 1000 }], tenders, customer: { accountId: customer.id }, ...extra } as any, LIMITS)
const owed = () => acc.accountBalance(db, customer.id)
const drawer = async () => (await shifts.summarize(db, await db.posShift.findUnique({ where: { id: shiftId } }))).expectedUsd
const giveBack = async (order: any, method: string, quantity = 1, value = 1000) => {
  const item = await db.orderItem.findFirst({ where: { orderId: order.id }, select: { id: true } })
  return returns.createPosReturn(cashier, { clientRef: ref(), terminalId: T, orderNumber: order.orderNumber, items: [{ orderItemId: item.id, quantity, condition: 'SELLABLE' }], reason: 'Changed mind', expectedValue: value, refundMethod: method } as any, T)
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pos = await import('@/lib/pos'); shifts = await import('@/lib/pos-shift'); returns = await import('@/lib/pos-returns'); approvals = await import('@/lib/pos-approval'); auth = await import('@/lib/auth')
  acc = await import('@/lib/pos-accounts'); history = await import('@/lib/pos-history'); tz = await import('@/lib/admin-datetime'); storeTz = await import('@/lib/store-timezone')
  // $10 a unit, so an amount in cents / 1000 is the quantity.
  productId = (await db.product.create({ data: { name: `${stamp} tile`, slug: stamp.toLowerCase(), sku: stamp, basePrice: 1000, status: 'ACTIVE', inventory: { create: { quantity: 500 } } } })).id
  const make = async (tag: string, role: string, name: string) => db.user.create({ data: { email: `${stamp.toLowerCase()}-${tag}@example.com`, name, role, passwordHash: await auth.hashPassword('manager-password-1') }, select: { id: true, name: true, email: true, role: true, passwordHash: true } })
  cashier = await make('cashier', 'SUPPORT', 'Rana Acc'); cashier2 = await make('cashier2', 'SUPPORT', 'Sami Acc'); manager = await make('manager', 'MANAGER', 'Nadim Acc')
  customer = await make('customer', 'CUSTOMER', 'Khalil Builder'); walkIn = await make('walkin', 'CUSTOMER', 'No Account')
  await approvals.setOwnPin(manager, '482916', 'manager-password-1')
  registerId = (await db.posRegister.create({ data: { name: `${stamp} A` } })).id
  register2 = (await db.posRegister.create({ data: { name: `${stamp} B` } })).id
  shiftId = (await shifts.openShift(cashier.id, { registerId, terminalId: T, openingUsd: 10_000, openingLbp: 0 })).id
  await shifts.openShift(cashier2.id, { registerId: register2, terminalId: T2, openingUsd: 0, openingLbp: 0 })
})

after(async () => {
  const ids = (await db.order.findMany({ where: { clientRef: { startsWith: stamp } }, select: { id: true } })).map((o: any) => o.id)
  await db.customerAccountEntry.deleteMany({ where: { userId: { in: [customer?.id, walkIn?.id].filter(Boolean) } } })
  await db.customerAccount.deleteMany({ where: { userId: { in: [customer?.id, walkIn?.id].filter(Boolean) } } })
  await db.returnItem.deleteMany({ where: { returnRequest: { orderId: { in: ids } } } })
  await db.returnRequest.deleteMany({ where: { orderId: { in: ids } } })
  await db.inventoryMovement.deleteMany({ where: { inventory: { productId } } })
  await db.orderEvent.deleteMany({ where: { orderId: { in: ids } } })
  await db.paymentTransaction.deleteMany({ where: { orderId: { in: ids } } })
  await db.orderItem.deleteMany({ where: { orderId: { in: ids } } })
  await db.order.deleteMany({ where: { id: { in: ids } } })
  await db.posCashMovement.deleteMany({ where: { shift: { registerId: { in: [registerId, register2] } } } })
  await db.posShift.deleteMany({ where: { registerId: { in: [registerId, register2] } } })
  await db.posRegister.deleteMany({ where: { id: { in: [registerId, register2] } } })
  await db.posManagerPin.deleteMany({ where: { userId: manager?.id } })
  await db.inventoryItem.deleteMany({ where: { productId } })
  await db.product.deleteMany({ where: { id: productId } })
  await db.user.deleteMany({ where: { id: { in: [cashier, cashier2, manager, customer, walkIn].map(u => u?.id).filter(Boolean) } } })
  await db.$disconnect?.()
})

describe('selling on account', () => {
  let first: any, split: any
  it('is refused until a manager switches it on for the customer, and never for a walk-in sale', async () => {
    await assert.rejects(sale([{ method: 'ON_ACCOUNT', amount: 2000 }]), (e: any) => e.code === 'NO_ACCOUNT')
    await assert.rejects(sale([{ method: 'ON_ACCOUNT', amount: 2000 }], { customer: undefined }), /Find the customer first/)
    await assert.rejects(acc.setCreditLimit(cashier.id, 5000, '', manager.id), /customer accounts only/)
    await acc.setCreditLimit(customer.id, 5000, 'Builder, pays monthly', manager.id)
    assert.deepEqual(await acc.accountSummary(db, customer.id), { limit: 5000, balance: 0, available: 5000, enabled: true })
  })

  it('within the limit: the sale goes on the account, and the drawer does not change', async () => {
    const before = await drawer()
    first = (await sale([{ method: 'ON_ACCOUNT', amount: 2000 }])).order
    assert.equal(await owed(), 2000)
    assert.equal(await drawer(), before)
    const entry = await db.customerAccountEntry.findFirst({ where: { orderId: first.id } })
    assert.equal(entry.type, 'CHARGE'); assert.equal(entry.amount, 2000); assert.equal(entry.approvedById, null)
    const order = await db.order.findUnique({ where: { id: first.id }, include: { paymentTransactions: true } })
    assert.equal(order.paymentStatus, 'PAID', 'the sale is settled to the account, not left unpaid on the order')
    assert.equal(order.paymentTransactions[0].provider, 'pos_account')
  })

  it('above the limit only with a manager\'s PIN, and the approval is recorded', async () => {
    await assert.rejects(sale([{ method: 'ON_ACCOUNT', amount: 4000 }]), (e: any) => e.code === 'APPROVAL_REQUIRED')
    await assert.rejects(sale([{ method: 'ON_ACCOUNT', amount: 4000 }], { approval: { managerId: manager.id, pin: '000000' } }), (e: any) => String(e.code).startsWith('APPROVAL'))
    const { order } = await sale([{ method: 'ON_ACCOUNT', amount: 4000 }], { approval: { managerId: manager.id, pin: '482916' } })
    assert.equal(await owed(), 6000)
    assert.equal((await db.customerAccountEntry.findFirst({ where: { orderId: order.id } })).approvedById, manager.id)
  })

  it('part cash, part on account: only the account part is owed, the cash is in the drawer', async () => {
    const before = await drawer()
    split = (await sale([{ method: 'CASH', amount: 1000 }, { method: 'ON_ACCOUNT', amount: 1000 }], { approval: { managerId: manager.id, pin: '482916' } })).order
    assert.equal(await owed(), 7000)
    assert.equal(await drawer(), before + 1000)
  })

  it('a return goes back on the account: no cash for what was never paid', async () => {
    // Cash chosen on a sale paid on account: nothing comes out of the drawer, the value goes back on the account.
    const before = await drawer()
    const r = await giveBack(first, 'CASH')
    assert.deepEqual(r.refund.parts, [{ method: 'ON_ACCOUNT', amount: 1000 }])
    assert.equal(await drawer(), before)
    assert.equal(await owed(), 6000)
    // The split sale: its cash part may come back as cash, once; after that, back on the account.
    await giveBack(split, 'CASH')
    assert.equal(await drawer(), before - 1000)
    const second = await giveBack(split, 'CASH')
    assert.deepEqual(second.refund.parts, [{ method: 'ON_ACCOUNT', amount: 1000 }])
    assert.equal(await drawer(), before - 1000)
    assert.equal(await owed(), 5000)
    // Coins can't come back for what was paid on account.
    await assert.rejects(giveBack(first, 'COINS'), /coins|Nothing is left/)
  })
})

describe('payments toward the account', () => {
  it('at the POS: cash goes into the drawer, never more than owed, and a repeat is one payment', async () => {
    const before = await drawer()
    const clientRef = `${stamp}-pay-1`
    const pay = (amount: number, ref = clientRef) => acc.receivePayment({ userId: customer.id, amount, method: 'CASH', clientRef: ref }, { actorId: cashier.id, terminalId: T })
    await assert.rejects(pay(999_999, `${stamp}-pay-x`), (e: any) => e.code === 'MORE_THAN_OWED')
    const a = await pay(1500)
    const b = await pay(1500)
    assert.equal(a.replay, false); assert.equal(b.replay, true)
    assert.equal(await owed(), 3500)
    assert.equal(await drawer(), before + 1500)
    // Someone else cannot replay the reference.
    await assert.rejects(acc.receivePayment({ userId: customer.id, amount: 1500, method: 'CASH', clientRef }, { actorId: cashier2.id, terminalId: T2 }), /Unknown payment/)
  })

  it('in pounds, at the rate in force', async () => {
    const rate = (await (await import('@/lib/pos-fx')).currentRate())
    if (!rate) return // no rate set on this database: pounds are covered where one is
    await assert.rejects(acc.receivePayment({ userId: customer.id, lbp: 90_000, method: 'CASH_LBP', clientRef: `${stamp}-lbp-0` }, { actorId: cashier.id, terminalId: T, rate: rate.lbpPerUsd + 1 }), (e: any) => e.code === 'RATE_CHANGED')
    const before = await owed()
    const { entry } = await acc.receivePayment({ userId: customer.id, lbp: rate.lbpPerUsd * 5, method: 'CASH_LBP', clientRef: `${stamp}-lbp-1` }, { actorId: cashier.id, terminalId: T, rate: rate.lbpPerUsd })
    assert.equal(entry.amount, -500); assert.equal(entry.lbp, rate.lbpPerUsd * 5)
    assert.equal(await owed(), before - 500)
  })

  it('in the admin (a bank transfer): no register; a correction needs a reason', async () => {
    const before = await owed()
    const { entry } = await acc.receivePayment({ userId: customer.id, amount: 1000, method: 'BANK_TRANSFER', clientRef: `${stamp}-bank-1`, note: 'Transfer ref 7781' }, { actorId: manager.id })
    assert.equal(entry.shiftId, null)
    await assert.rejects(acc.adjustAccount(customer.id, -100, '', manager.id), /Say why/)
    await acc.adjustAccount(customer.id, -100, 'Rounding written off', manager.id)
    assert.equal(await owed(), before - 1100)
  })

  it('two tills charging the same account at once: the limit holds', async () => {
    await acc.setCreditLimit(customer.id, (await owed()) + 3000, null, manager.id)
    const results = await Promise.allSettled([sale([{ method: 'ON_ACCOUNT', amount: 2000 }]), sale([{ method: 'ON_ACCOUNT', amount: 2000 }], {}, cashier2, T2)])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'only one fits under the limit')
    assert.equal((results.find(r => r.status === 'rejected') as any).reason.code, 'APPROVAL_REQUIRED')
    const s = await acc.accountSummary(db, customer.id)
    assert.ok(s!.balance <= s!.limit)
  })

  it('the statement adds up, the list shows who owes what, and the shift closes exactly', async () => {
    const st = await acc.accountStatement(customer.id)
    assert.equal(st.rows[0].balance, await owed(), 'the newest line shows today\'s balance')
    assert.equal(st.rows.reduce((s: number, r: any) => s + r.amount, 0), await owed())
    assert.ok(st.rows.some((r: any) => r.type === 'PAYMENT' && r.method === 'BANK_TRANSFER' && r.note === 'Transfer ref 7781'))
    assert.ok(st.rows.some((r: any) => r.type === 'CHARGE' && r.approvedBy === 'Nadim Acc'))
    assert.equal(st.aging.d30, await owed(), 'everything owed is from today')
    const list = await acc.accountsList()
    const row = list.rows.find(r => r.userId === customer.id)!
    assert.equal(row.balance, await owed()); assert.equal(row.name, 'Khalil Builder')
    const shift = await db.posShift.findUnique({ where: { id: shiftId } })
    const expected = (await shifts.summarize(db, shift)).expectedUsd
    const closed = await shifts.closeShift(cashier.id, T, { countedUsd: expected, countedLbp: (await shifts.summarize(db, shift)).expectedLbp }, async () => null)
    assert.equal(closed.countedUsd - closed.expectedUsd, 0)
    const report = await shifts.shiftReport(shiftId)
    assert.equal(report!.accountPayments.byMethod.CASH, 1500)
    // Either till may have won the race above, so count this shift's on-account charges from the ledger.
    const charged = (await db.customerAccountEntry.aggregate({ where: { shiftId, type: 'CHARGE' }, _sum: { amount: true } }))._sum.amount
    assert.equal(report!.sales.byMethod.ON_ACCOUNT, charged)
    assert.ok(charged === 2000 + 4000 + 1000 || charged === 2000 + 4000 + 1000 + 2000)
  })

  it('the Payments list shows account payments, and keeps on-account sales out of money taken', async () => {
    const day = tz.zonedDayKey(new Date(), await storeTz.getStoreTimezone())
    const p = await history.posHistory('payments', { from: day, to: day, cashier: 'Rana Acc' }) as any
    assert.ok(p.rows.some((r: any) => r.type === 'Account payment' && r.method === 'CASH' && r.amount === 1500))
    assert.ok(p.rows.some((r: any) => r.type === 'On account'))
    const money = p.rows.filter((r: any) => r.method !== 'ON_ACCOUNT').reduce((s: number, r: any) => s + r.amount, 0)
    assert.equal(p.totals.net, money)
  })
})
