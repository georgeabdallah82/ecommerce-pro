import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Supplier bills and payables (lib/payables-server.ts, docs/erp-payables-2026-12.md), on a real PostgreSQL:
// locking, retries, overpayment, voiding, sequential numbers, the database's own refusal to delete or rewrite, and the
// bill a purchase order receipt makes.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/payables.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `PAYB${Date.now().toString(36)}`
let db: any, pay: typeof import('@/lib/payables-server'), calc: typeof import('@/lib/payables')
let actor = { id: '' }
const supplierName = (tag: string) => `${stamp} ${tag} Supplies`
const line = (unitCost: number, quantity = 1) => ({ description: 'Boxes', quantity, unitCost })
const owedTo = async (name: string) => {
  const { bills, payments } = await pay.loadSupplierLedger(name.toLowerCase())
  const { bills: s, credit } = calc.allocate(bills, payments)
  return { owed: [...s.values()].reduce((n, b) => n + b.open, 0), credit }
}
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
// Background audit writes are not used here: payables log inside the transaction, so the row is there at once.
const auditFor = (entityId: string, action: string) => db.auditLog.findFirst({ where: { entityId, action } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pay = await import('@/lib/payables-server'); calc = await import('@/lib/payables')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Payables test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('bills', () => {
  it('a bill gets the next number, the supplier\'s terms, and its log entry in the same transaction', async () => {
    // Adds this supplier's terms to the saved ones and keeps the usual terms as they are: other test files read them too.
    const saved = calc.readTerms((await db.setting.findUnique({ where: { key: calc.TERMS_KEY } }))?.value)
    await pay.saveTerms(actor, { default: saved.default, suppliers: { ...saved.suppliers, [supplierName('terms').toLowerCase()]: 10 } })
    const a = await pay.createBill(actor, { supplierName: supplierName('terms'), issuedOn: '2026-12-01', lines: [line(1500, 2)] })
    const b = await pay.createBill(actor, { supplierName: supplierName('other'), issuedOn: '2026-12-01', lines: [line(100)] })
    assert.match(a.number, /^BILL-\d{5}$/)
    assert.equal(Number(b.number.slice(5)), Number(a.number.slice(5)) + 1)
    assert.equal(a.total, 3000)
    assert.equal(a.dueOn.toISOString().slice(0, 10), '2026-12-11')
    assert.equal(b.dueOn.toISOString().slice(0, 10), new Date(Date.UTC(2026, 11, 1 + saved.default)).toISOString().slice(0, 10))
    assert.ok(await auditFor(a.id, 'payables.bill_created'))
  })

  it('a retried save (same clientRef) makes one bill', async () => {
    const clientRef = `${stamp}-retry-bill`
    const [x, y] = await Promise.all([1, 2].map(() => pay.createBill(actor, { supplierName: supplierName('retry'), clientRef, lines: [line(700)] }).catch(e => e)))
    const ids = [x, y].filter(r => r && r.id).map(r => r.id)
    assert.ok(ids.length >= 1)
    assert.equal(await db.supplierBill.count({ where: { clientRef } }), 1)
  })

  it('five bills saved at once get five different numbers', async () => {
    const made = await Promise.all([1, 2, 3, 4, 5].map(i => pay.createBill(actor, { supplierName: supplierName(`burst${i}`), lines: [line(100 * i)] })))
    assert.equal(new Set(made.map(b => b.number)).size, 5)
  })

  it('refuses bad input in plain words', async () => {
    for (const [input, text] of [
      [{ supplierName: '', lines: [line(100)] }, /Choose the supplier/],
      [{ supplierName: 'x', lines: [] }, /at least one line/],
      [{ supplierName: 'x', lines: [line(0)] }, /total must be more than 0/],
      [{ supplierName: 'x', lines: [{ description: 'a', quantity: 1.5, unitCost: 1 }] }, /whole number/],
      [{ supplierName: 'x', issuedOn: '2999-01-01', lines: [line(100)] }, /cannot be in the future/],
      [{ supplierName: 'x', issuedOn: '2026-12-10', dueOn: '2026-12-01', lines: [line(100)] }, /before the bill date/],
      [{ supplierName: 'x', lines: [line(2_000_000_000)] }, /between/],
    ] as const) {
      const r = await refusal(pay.createBill(actor, input as never))
      assert.ok(r && text.test(r.message), `${JSON.stringify(input)} -> ${r?.message}`)
    }
  })
})

describe('payments', () => {
  it('more than is owed is refused unless it is paying ahead', async () => {
    const name = supplierName('over')
    await pay.createBill(actor, { supplierName: name, lines: [line(5000)] })
    const r = await refusal(pay.recordPayment(actor, { supplierName: name, amount: 6000, method: 'CASH' }))
    assert.equal(r?.code, 'MORE_THAN_OWED')
    await pay.recordPayment(actor, { supplierName: name, amount: 6000, method: 'CASH', payAhead: true })
    assert.deepEqual(await owedTo(name), { owed: 0, credit: 1000 })
  })

  it('two people paying the whole balance at the same moment: one is recorded, the other refused', async () => {
    const name = supplierName('race')
    await pay.createBill(actor, { supplierName: name, lines: [line(4000)] })
    const results = await Promise.all([1, 2].map(() => pay.recordPayment(actor, { supplierName: name, amount: 4000, method: 'BANK_TRANSFER' }).then(() => 'ok', e => e.code)))
    assert.deepEqual(results.sort(), ['MORE_THAN_OWED', 'ok'])
    assert.equal(await db.supplierPayment.count({ where: { supplierKey: name.toLowerCase(), voidedAt: null } }), 1)
  })

  it('a retried payment (same clientRef) is recorded once', async () => {
    const name = supplierName('payretry')
    await pay.createBill(actor, { supplierName: name, lines: [line(4000)] })
    const clientRef = `${stamp}-retry-pay`
    await Promise.all([1, 2, 3].map(() => pay.recordPayment(actor, { supplierName: name, amount: 1000, method: 'CASH', clientRef }).catch(() => null)))
    assert.equal(await db.supplierPayment.count({ where: { clientRef } }), 1)
    assert.equal((await owedTo(name)).owed, 3000)
  })

  it('a payment for another supplier\'s bill, or a voided bill, is refused', async () => {
    const mine = await pay.createBill(actor, { supplierName: supplierName('mine'), lines: [line(1000)] })
    const r = await refusal(pay.recordPayment(actor, { supplierName: supplierName('theirs'), billId: mine.id, amount: 100, method: 'CASH', payAhead: true }))
    assert.match(r!.message, /not one of this supplier/)
    await pay.voidBill(actor, mine.id, 'Entered twice')
    const v = await refusal(pay.recordPayment(actor, { supplierName: supplierName('mine'), billId: mine.id, amount: 100, method: 'CASH', payAhead: true }))
    assert.match(v!.message, /voided/)
  })

  it('refuses an unknown method or a zero amount', async () => {
    assert.match((await refusal(pay.recordPayment(actor, { supplierName: 'x', amount: 100, method: 'BITCOIN' })))!.message, /how it was paid/)
    assert.match((await refusal(pay.recordPayment(actor, { supplierName: 'x', amount: 0, method: 'CASH' })))!.message, /between/)
  })
})

describe('voiding', () => {
  it('voiding a bill keeps it, logs it, and its payment becomes credit; a second void is refused', async () => {
    const name = supplierName('void')
    const b = await pay.createBill(actor, { supplierName: name, lines: [line(2500)] })
    await pay.recordPayment(actor, { supplierName: name, billId: b.id, amount: 2500, method: 'CASH' })
    await pay.voidBill(actor, b.id, 'Wrong supplier')
    assert.deepEqual(await owedTo(name), { owed: 0, credit: 2500 })
    assert.ok(await auditFor(b.id, 'payables.bill_voided'))
    assert.equal((await refusal(pay.voidBill(actor, b.id, 'Again')))?.status, 409)
    assert.match((await refusal(pay.voidBill(actor, b.id, '')))!.message, /Say why/)
  })

  it('voiding a payment makes it owed again', async () => {
    const name = supplierName('voidpay')
    await pay.createBill(actor, { supplierName: name, lines: [line(1200)] })
    const p = await pay.recordPayment(actor, { supplierName: name, amount: 1200, method: 'CHEQUE', reference: 'CHQ 1' })
    await pay.voidPayment(actor, p.id, 'Cheque bounced')
    assert.equal((await owedTo(name)).owed, 1200)
  })
})

describe('the database keeps the history whatever the code does', () => {
  it('refuses deleting a bill, a line or a payment, and changing an amount; voiding once is the only change', async () => {
    const name = supplierName('guard')
    const b = await pay.createBill(actor, { supplierName: name, lines: [line(900)] })
    const p = await pay.recordPayment(actor, { supplierName: name, amount: 900, method: 'CASH' })
    const raw = (sql: string) => refusal(db.$executeRawUnsafe(sql))
    assert.match((await raw(`DELETE FROM "SupplierBill" WHERE id = '${b.id}'`))!.message, /never deleted/)
    assert.match((await raw(`DELETE FROM "SupplierBillLine" WHERE "billId" = '${b.id}'`))!.message, /never deleted/)
    assert.match((await raw(`DELETE FROM "SupplierPayment" WHERE id = '${p.id}'`))!.message, /never deleted/)
    assert.match((await raw(`UPDATE "SupplierBill" SET total = 1 WHERE id = '${b.id}'`))!.message, /cannot change/)
    assert.match((await raw(`UPDATE "SupplierPayment" SET amount = 1 WHERE id = '${p.id}'`))!.message, /cannot change/)
    assert.match((await raw(`UPDATE "SupplierBillLine" SET quantity = 2 WHERE "billId" = '${b.id}'`))!.message, /cannot be changed/)
    assert.match((await raw(`UPDATE "SupplierPayment" SET amount = -5, "voidedAt" = NULL WHERE id = '${p.id}'`))!.message, /cannot change|check constraint/)
    assert.match((await raw(`UPDATE "SupplierBill" SET "voidedAt" = now() WHERE id = '${b.id}'`))!.message, /void_has_reason/)
    await pay.voidPayment(actor, p.id, 'Test')
    assert.match((await raw(`UPDATE "SupplierPayment" SET "voidReason" = 'other' WHERE id = '${p.id}'`))!.message, /already voided/)
    assert.equal((await db.supplierBill.findUnique({ where: { id: b.id } })).total, 900)
  })
})

describe('bills from purchase order receipts', () => {
  it('what arrived is billed at the order\'s unit costs, once per receipt; nothing when turned off or no supplier', async () => {
    const name = supplierName('po')
    const po = { id: `${stamp}-po`, number: `PO-${stamp}`, supplierName: name, currency: 'USD' }
    const lines = [{ productId: 'p1', variantId: null, description: 'Cups', quantity: 4, unitCost: 250 }, { productId: 'p2', variantId: null, description: 'Plates', quantity: 0, unitCost: 900 }]
    const first = await db.$transaction((tx: any) => pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: po, lines }))
    assert.equal(first.total, 1000)
    assert.equal(first.source, 'PURCHASE_ORDER')
    assert.equal(first.reference, po.number)
    assert.equal(await db.supplierBillLine.count({ where: { billId: first.id } }), 1)
    assert.equal(await db.$transaction((tx: any) => pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: { ...po, supplierName: null }, lines })), null)
    // Turned off inside a transaction that is then rolled back: no other connection (test file, or the owner's own
    // setting) ever sees the switch change.
    const ROLLBACK = new Error('roll back')
    let offResult: unknown = 'not run'
    await db.$transaction(async (tx: any) => {
      await tx.setting.upsert({ where: { key: calc.AUTO_BILL_KEY }, create: { key: calc.AUTO_BILL_KEY, value: 'false' }, update: { value: 'false' } })
      offResult = await pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: po, lines })
      throw ROLLBACK
    }).catch((e: unknown) => { if (e !== ROLLBACK) throw e })
    assert.equal(offResult, null)
  })

  it('the supplier\'s VAT at the order\'s rate is added on top of what arrived, to reclaim', async () => {
    const name = supplierName('vat')
    const po = { id: `${stamp}-povat`, number: `POV-${stamp}`, supplierName: name, currency: 'USD', vatBps: 1100 }
    const bill = await db.$transaction((tx: any) => pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: po, lines: [{ productId: 'p1', variantId: null, description: 'Cups', quantity: 4, unitCost: 250 }] }))
    assert.equal(bill.vatAmount, 110)
    assert.equal(bill.total, 1110)
    const lines = await db.supplierBillLine.findMany({ where: { billId: bill.id } })
    assert.equal(lines.reduce((n: number, l: any) => n + l.total, 0), 1000)
    const none = await db.$transaction((tx: any) => pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: { ...po, vatBps: 0 }, lines: [{ productId: 'p1', variantId: null, description: 'Cups', quantity: 1, unitCost: 250 }] }))
    assert.equal(none.vatAmount, 0)
    assert.equal(none.total, 250)
  })

  it('an order\'s VAT rate stays between 0 and 50%', async () => {
    const refused = await db.$executeRawUnsafe(`INSERT INTO "PurchaseOrder" (id, number, "vatBps", "updatedAt") VALUES ('${stamp}-povbad', 'POB-${stamp}', 6000, now())`).then(() => null, (e: Error) => e)
    assert.match(refused!.message, /PurchaseOrder_vat_range|check constraint/)
  })

  it('a receipt transaction that fails keeps no bill', async () => {
    const name = supplierName('rollback')
    const po = { id: `${stamp}-po2`, number: `PO2-${stamp}`, supplierName: name, currency: 'USD' }
    await refusal(db.$transaction(async (tx: any) => {
      await pay.billForReceipt(tx, { actorId: actor.id, purchaseOrder: po, lines: [{ productId: 'p', variantId: null, description: 'x', quantity: 1, unitCost: 100 }] })
      throw new Error('receipt failed after the bill')
    }))
    assert.equal(await db.supplierBill.count({ where: { supplierKey: name.toLowerCase() } }), 0)
  })
})
