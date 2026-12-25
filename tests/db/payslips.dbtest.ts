import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Payslips on a real PostgreSQL (docs/payslips-2026-12.md): who may see one, and emailing them. Uses a past month no
// payroll has yet; emails are not sent (no email key), so sending reports "skipped".
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
delete process.env.RESEND_API_KEY

const stamp = `PS${Date.now()}`
let db: any, ps: typeof import('@/lib/payslips')
let n = 0
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status } } }
const user = async (role: string, email = true) => db.user.create({ data: { email: email ? `${stamp.toLowerCase()}-${++n}@example.com` : `${stamp.toLowerCase()}-${++n}@phone.invalid`, name: `Slip ${n}`, role, passwordHash: 'x' } })
async function freeMonth() {
  for (let i = 0; i < 400; i++) {
    const k = `${1980 + Math.floor(Math.random() * 20)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}`
    if (!(await db.payrollRun.findUnique({ where: { month: k } }))) return k
  }
  throw new Error('no free month')
}
// A payroll's lines are written as a draft (the database refuses lines under a paid payroll), then it is marked paid.
const run = async (status: 'DRAFT' | 'PAID', people: { id: string; name: string }[]) => {
  const r = await db.payrollRun.create({ data: {
    month: await freeMonth(), status: 'DRAFT', total: people.length * 51500,
    lines: { create: people.map(p => ({ userId: p.id, name: p.name, kind: 'MONTHLY', base: 60000, commission: 2500, bonus: 5000, deductions: 1000, advance: 15000, net: 51500 })) },
  }, include: { lines: true } })
  if (status === 'PAID') await db.payrollRun.update({ where: { id: r.id }, data: { status: 'PAID', method: 'CASH', paidOn: new Date('2026-12-01T00:00:00Z') } })
  return r
}

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ps = await import('@/lib/payslips')
})

describe('payslips', () => {
  it('the owner sees any; staff see their own once paid; nobody else sees it', async () => {
    const owner = await user('ADMIN'), rami = await user('SUPPORT'), maya = await user('SUPPORT')
    const paid = await run('PAID', [rami, maya])
    const draft = await run('DRAFT', [rami])
    const ramiPaid = paid.lines.find((l: any) => l.userId === rami.id), ramiDraft = draft.lines[0]
    const slip = await ps.payslipFor(owner, ramiPaid.id)
    assert.deepEqual([slip.name, slip.net, slip.gross, slip.paid, slip.paidOn], [rami.name, 51500, 66500, true, '2026-12-01'])
    assert.equal((await ps.payslipFor(owner, ramiDraft.id)).paid, false, 'the owner sees drafts, marked as such')
    assert.equal((await ps.payslipFor(rami, ramiPaid.id)).id, ramiPaid.id, 'their own, paid')
    assert.equal((await refusal(ps.payslipFor(rami, ramiDraft.id)))?.status, 404, 'not their draft')
    assert.equal((await refusal(ps.payslipFor(maya, ramiPaid.id)))?.status, 404, 'not someone else\'s')
    assert.equal((await refusal(ps.payslipFor(rami, 'nope')))?.status, 404)
    const mine = await ps.myPayslips(rami.id)
    assert.ok(mine.some(m => m.id === ramiPaid.id))
    assert.ok(!mine.some(m => m.id === ramiDraft.id), 'drafts are not listed for staff')
  })

  it('emails go from a paid payroll only, by someone who manages payroll; people without an address are named', async () => {
    const owner = await user('ADMIN'), staff = await user('SUPPORT'), noEmail = await user('SUPPORT', false)
    const draft = await run('DRAFT', [staff])
    assert.equal((await refusal(ps.emailPayslips(owner, { runId: draft.id })))?.status, 409)
    const paid = await run('PAID', [staff, noEmail])
    assert.equal((await refusal(ps.emailPayslips(staff, { runId: paid.id })))?.status, 403)
    const r = await ps.emailPayslips(owner, { runId: paid.id })
    assert.deepEqual(r.noEmail, [noEmail.name])
    assert.equal(r.sent + r.skipped + r.failed, 1, 'one person had an address')
    assert.equal((await refusal(ps.emailPayslips(owner, { runId: paid.id, lineId: 'nope' })))?.status, 404)
  })
})
