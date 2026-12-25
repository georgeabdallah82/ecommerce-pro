import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Repeat supplier bills on a real PostgreSQL (docs/repeat-bills-2026-12.md): set up, made as ordinary bills once per
// date, ended after the last date, paused and resumed, and counted in the cash forecast until made.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RB${Date.now()}`
let db: any, rb: typeof import('@/lib/repeat-bills')
let actor: { id: string }
let n = 0
const today = new Date()
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status } } }
// A first date of today when today is the 1st to the 28th; otherwise the 1st of next month (made by passing that day as "now").
const firstDay = () => today.getUTCDate() <= 28 ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1))

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  rb = await import('@/lib/repeat-bills')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Repeat bill test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('repeat supplier bills', () => {
  it('refuses what cannot be scheduled', async () => {
    const base = { supplierName: `Landlord ${stamp}`, description: 'Rent', total: 50000, everyMonths: 1, startOn: ymd(firstDay()) }
    assert.match((await refusal(rb.createRepeatBill(actor, { ...base, supplierName: '' })))!.message, /Choose the supplier/)
    assert.match((await refusal(rb.createRepeatBill(actor, { ...base, everyMonths: 2 })))!.message, /every 1, 3, 6 or 12/)
    assert.match((await refusal(rb.createRepeatBill(actor, { ...base, vatAmount: 50000 })))!.message, /VAT must be less/)
    assert.match((await refusal(rb.createRepeatBill(actor, { ...base, startOn: '2001-01-01' })))!.message, /cannot be in the past/)
    assert.match((await refusal(rb.createRepeatBill(actor, { ...base, startOn: '2027-01-30' }, new Date('2027-01-02T00:00:00Z'))))!.message, /1st to the 28th/)
    await assert.rejects(db.repeatBill.create({ data: { supplierName: 'x', supplierKey: 'x', description: 'x', currency: 'USD', total: 0, everyMonths: 1, dayOfMonth: 1, nextOn: new Date() } }), /RepeatBill_total_positive/)
  })

  it('makes one ordinary bill for its date, however many runs; then moves on, and ends after its last date', async () => {
    const start = firstDay(), now = start
    const supplierName = `Landlord ${stamp}-${++n}`
    const r = await rb.createRepeatBill(actor, { supplierName, description: 'Shop rent', total: 55000, vatAmount: 5000, everyMonths: 1, startOn: ymd(start), endOn: ymd(start), reference: 'Lease 7' }, now)
    // Two runs at once, then a third: one bill.
    const [a, b] = await Promise.all([rb.issueDueRepeatBills(now, [r.id]), rb.issueDueRepeatBills(now, [r.id])])
    await rb.issueDueRepeatBills(now, [r.id])
    assert.equal(a.failed + b.failed, 0, 'a run racing another is not a failure')
    const bills = await db.supplierBill.findMany({ where: { clientRef: { startsWith: `repeatbill:${r.id}:` } }, include: { lines: true } })
    assert.equal(bills.length, 1)
    const bill = bills[0]
    assert.deepEqual([bill.supplierName, bill.total, bill.vatAmount, ymd(bill.issuedOn), bill.reference, bill.lines[0].description, bill.lines[0].total], [supplierName, 55000, 5000, ymd(start), 'Lease 7', 'Shop rent', 50000])
    assert.ok(bill.dueOn >= bill.issuedOn, 'due by the supplier terms')
    const after = await db.repeatBill.findUnique({ where: { id: r.id } })
    assert.deepEqual([after.status, after.issuedCount, after.lastBillId, after.lastError], ['ended', 1, bill.id, null], 'its last date passed: ended')
    assert.equal((await rb.setRepeatBillStatus(actor, r.id, 'active').catch((e: any) => e)).status, 409, 'an ended one stays ended')
  })

  it('paused: nothing made; resumed: the next date from today, skipping missed ones; counted in the cash forecast until made', async () => {
    const start = new Date(firstDay().getTime() + 86_400_000 * 3)
    const startOn = start.getUTCDate() <= 28 ? start : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
    const supplierName = `Internet ${stamp}-${++n}`
    const r = await rb.createRepeatBill(actor, { supplierName, description: 'Fibre', total: 4000, everyMonths: 1, startOn: ymd(startOn) })
    const { cashForecast } = await import('@/lib/cash-forecast-server')
    const f = await cashForecast(new Date(), 12)
    const mine = f.weeks.flatMap((w: any) => w.items).filter((i: any) => i.kind === 'repeatBill' && i.label.startsWith(supplierName))
    assert.ok(mine.length >= 1, 'the coming bills are in the forecast')
    assert.equal(mine[0].amount, 4000)
    await rb.setRepeatBillStatus(actor, r.id, 'paused')
    assert.equal((await rb.issueDueRepeatBills(new Date(startOn.getTime() + 86_400_000), [r.id])).issued, 0)
    const g = await cashForecast(new Date(), 12)
    assert.ok(!g.weeks.flatMap((w: any) => w.items).some((i: any) => i.label.startsWith(supplierName)), 'paused: not in the forecast')
    // Resumed well after its date: the next one is the first scheduled date from then.
    const later = new Date(Date.UTC(startOn.getUTCFullYear(), startOn.getUTCMonth() + 2, startOn.getUTCDate() + 1))
    const resumed = await rb.setRepeatBillStatus(actor, r.id, 'active', later)
    assert.equal(ymd(resumed.nextOn), ymd(new Date(Date.UTC(startOn.getUTCFullYear(), startOn.getUTCMonth() + 3, startOn.getUTCDate()))))
    assert.equal(await db.auditLog.count({ where: { entityId: r.id, action: { startsWith: 'payables.repeat_' } } }), 3)
  })
})
