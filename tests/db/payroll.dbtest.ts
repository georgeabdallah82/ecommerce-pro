import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Payroll on a real PostgreSQL (docs/payroll-2026-12.md): pay from salary or clocked hours, advances taken back, a
// paid payroll final, and the rules the database keeps by itself. Each run uses a past month no payroll has yet.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `PR${Date.now()}`
let db: any, pr: typeof import('@/lib/payroll')
let actor: { id: string }, month = ''
let n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), code: e?.code } } }
const staff = async (name: string) => (await db.user.create({ data: { email: `${stamp.toLowerCase()}-${++n}@example.com`, name: `${name} ${stamp}`, role: 'SUPPORT', passwordHash: 'x' } })).id as string
// A free month between 2001 and 2020: no payroll for it yet.
async function freeMonth() {
  for (let i = 0; i < 400; i++) {
    const y = 2001 + Math.floor(Math.random() * 20), m = 1 + Math.floor(Math.random() * 12)
    const k = `${y}-${String(m).padStart(2, '0')}`
    if (!(await db.payrollRun.findUnique({ where: { month: k } }))) return k
  }
  throw new Error('no free month')
}
const lineFor = (run: any, userId: string) => run.lines.find((l: any) => l.userId === userId)

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  pr = await import('@/lib/payroll')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Payroll test', role: 'ADMIN', passwordHash: 'x' } })).id }
  month = await freeMonth()
})

describe('payroll', () => {
  it('prepares a month from salaries and clocked hours, takes advances back, and is final once paid', async () => {
    const salaried = await staff('Salaried'), hourly = await staff('Hourly')
    await pr.savePay(actor, { userId: salaried, kind: 'MONTHLY', amount: 60000 })
    await pr.savePay(actor, { userId: hourly, kind: 'HOURLY', amount: 500, includeCommission: false })
    // 2h05m clocked inside the month, and a stint that ran past its end (only the part inside counts).
    const first = new Date(`${month}-10T08:00:00Z`)
    const { to } = await import('@/lib/payroll-math').then(m => m.monthRange(month))
    await db.timeEntry.createMany({ data: [
      { userId: hourly, clockIn: first, clockOut: new Date(first.getTime() + 125 * 60_000) },
      { userId: hourly, clockIn: new Date(to.getTime() - 60 * 60_000), clockOut: new Date(to.getTime() + 60 * 60_000) },
    ] })
    await pr.recordAdvance(actor, { userId: salaried, amount: 20000, method: 'CASH', paidOn: '2026-12-01' })
    const draft = await pr.prepareRun(actor, month)
    let run = await pr.loadRun(draft.id)
    const s = lineFor(run, salaried), h = lineFor(run, hourly)
    assert.equal(s.base, 60000)
    assert.equal(s.advance, 20000)
    assert.equal(s.net, 40000)
    assert.equal(h.minutes, 185, '2h05m + the hour inside the month')
    assert.equal(h.base, Math.round(185 * 500 / 60))
    // A bonus and a deduction on the draft, kept when it is prepared again.
    await pr.updateLine(actor, { lineId: s.id, bonus: 5000, deductions: 1000, note: 'Good month' })
    await pr.prepareRun(actor, month)
    run = await pr.loadRun(draft.id)
    const s2 = lineFor(run, salaried)
    assert.equal(s2.bonus, 5000); assert.equal(s2.deductions, 1000); assert.equal(s2.note, 'Good month')
    assert.equal(s2.net, 60000 + 5000 - 1000 - 20000)
    // Paid: final, the advance is taken back, and the database refuses any change.
    await pr.payRun(actor, { id: draft.id, method: 'BANK_TRANSFER', paidOn: '2026-12-20' })
    assert.equal((await pr.outstandingAdvances()).get(salaried) ?? 0, 0)
    assert.match((await refusal(pr.prepareRun(actor, month)))!.message, /is paid and cannot change/)
    assert.match((await refusal(pr.updateLine(actor, { lineId: s2.id, bonus: 1 })))!.message, /paid and cannot change/)
    assert.match((await refusal(db.payrollLine.update({ where: { id: s2.id }, data: { note: 'x' } })))!.message, /never changed/)
    assert.match((await refusal(db.payrollRun.delete({ where: { id: draft.id } })))!.message, /never changed/)
    assert.match((await refusal(pr.deleteDraft(actor, draft.id)))!.message, /kept for good/)
    assert.ok(await db.auditLog.findFirst({ where: { entityId: draft.id, action: 'payroll.paid' } }))
  })

  it('an advance bigger than the pay waits for the next payroll; one taken back cannot be voided', async () => {
    const who = await staff('Big advance')
    await pr.savePay(actor, { userId: who, kind: 'MONTHLY', amount: 10000 })
    const adv = await pr.recordAdvance(actor, { userId: who, amount: 15000, method: 'CASH', paidOn: '2026-12-01' })
    const m2 = await freeMonth()
    const run = await pr.prepareRun(actor, m2)
    const l = lineFor(await pr.loadRun(run.id), who)
    assert.equal(l.advance, 10000); assert.equal(l.net, 0)
    await pr.payRun(actor, { id: run.id, method: 'CASH', paidOn: '2026-12-21' })
    assert.equal((await pr.outstandingAdvances()).get(who), 5000)
    assert.match((await refusal(pr.voidAdvance(actor, adv.id, 'Mistake')))!.message, /already took this advance back/)
  })

  it('voiding an advance not yet taken back; the database keeps advances as they were', async () => {
    const who = await staff('Voided')
    const a = await pr.recordAdvance(actor, { userId: who, amount: 3000, method: 'BANK_TRANSFER', paidOn: '2026-12-02' })
    await pr.voidAdvance(actor, a.id, 'Paid twice by mistake')
    assert.equal((await pr.outstandingAdvances()).get(who) ?? 0, 0)
    assert.match((await refusal(pr.voidAdvance(actor, a.id, 'Again')))!.message, /already voided/)
    const b = await pr.recordAdvance(actor, { userId: who, amount: 1000, method: 'CASH', paidOn: '2026-12-02' })
    assert.match((await refusal(db.staffAdvance.update({ where: { id: b.id }, data: { amount: 2000 } })))!.message, /cannot change/)
    assert.match((await refusal(db.staffAdvance.delete({ where: { id: b.id } })))!.message, /never deleted/)
  })

  it('the cash forecast sees salaries still to pay, at the end of each month', async () => {
    const who = await staff('Forecast')
    await pr.savePay(actor, { userId: who, kind: 'MONTHLY', amount: 123_400 })
    const now = new Date()
    const thisMonth = now.toISOString().slice(0, 7)
    const coming = await pr.upcomingPayroll(now, 2)
    const paidNow = await db.payrollRun.findFirst({ where: { month: thisMonth, status: 'PAID' } })
    if (paidNow) return // this month's payroll is already paid on this database: only later months are listed
    const mine = coming.find(c => c.month === thisMonth)!
    assert.ok(mine && mine.amount >= 123_400, 'this month, with this salary in it')
    assert.equal(mine.on.getUTCDate(), new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate(), 'on the last day of the month')
  })

  it('refuses pay for a customer, a future month, a bad pay date, deductions above the pay, and two pays at once', async () => {
    const customer = (await db.user.create({ data: { email: `${stamp.toLowerCase()}-c@example.com`, name: 'Not staff', role: 'CUSTOMER', passwordHash: 'x' } })).id
    assert.match((await refusal(pr.savePay(actor, { userId: customer, kind: 'MONTHLY', amount: 100 })))!.message, /staff only/)
    const next = new Date(); next.setUTCMonth(next.getUTCMonth() + 1)
    assert.match((await refusal(pr.prepareRun(actor, next.toISOString().slice(0, 7))))!.message, /this month or one before/)
    const who = await staff('Rules')
    await pr.savePay(actor, { userId: who, kind: 'MONTHLY', amount: 2000 })
    const m3 = await freeMonth()
    const run = await pr.prepareRun(actor, m3)
    const l = lineFor(await pr.loadRun(run.id), who)
    assert.match((await refusal(pr.updateLine(actor, { lineId: l.id, deductions: 999999 })))!.message, /more than the pay/)
    assert.match((await refusal(pr.payRun(actor, { id: run.id, method: 'CASH', paidOn: '2999-01-01' })))!.message, /today or before/)
    const results = await Promise.allSettled([pr.payRun(actor, { id: run.id, method: 'CASH', paidOn: '2026-12-22' }), pr.payRun(actor, { id: run.id, method: 'CASH', paidOn: '2026-12-22' })])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'paid once')
    assert.match(String((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason?.message), /already paid/)
  })
})
