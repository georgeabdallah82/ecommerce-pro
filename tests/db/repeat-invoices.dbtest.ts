import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Repeat invoices on a real PostgreSQL, with the email provider stubbed (docs/repeat-invoices-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `RPT${Date.now()}`
const SITE = 'https://shop.example.com'
const DAY = 86_400_000
let db: any, rep: typeof import('@/lib/repeat-invoices')
let actor: { id: string }
const realFetch = globalThis.fetch
const outbox: Array<{ to: string; subject: string; text: string }> = []
let n = 0
const newCustomer = async (email = `${stamp.toLowerCase()}${++n}@example.com`) => (await db.user.create({ data: { email, name: `Monthly ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
const ymd = (d: Date) => d.toISOString().slice(0, 10)
// A start date `days` from today; past the 28th, the 1st of the next month.
const startIn = (days: number) => { const t = new Date(Date.now() + days * DAY); return ymd(t.getUTCDate() > 28 ? new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)) : t) }
const setUp = (userId: string, extra: Record<string, unknown> = {}) => rep.createRepeatInvoice(actor, { userId, startOn: startIn(1), everyMonths: 1, lines: [{ description: 'Monthly supply', quantity: 2, unitPrice: 1500 }], ...extra })
const invoicesOf = (userId: string) => db.customerInvoice.findMany({ where: { userId }, orderBy: { issuedOn: 'asc' } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  rep = await import('@/lib/repeat-invoices')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Repeat test', role: 'ADMIN', passwordHash: 'x' } })).id }
  process.env.RESEND_API_KEY = 're_test_not_a_real_key'; process.env.EMAIL_FROM = 'Shop <shop@example.com>'
  globalThis.fetch = (async (input: any, init?: any) => {
    const href = String(input?.url ?? input)
    if (href.includes('resend.com')) { const b = JSON.parse(String(init.body)); outbox.push({ to: b.to, subject: b.subject, text: b.text }); return new Response(JSON.stringify({ id: `em_${outbox.length}` }), { status: 200, headers: { 'content-type': 'application/json' } }) }
    return realFetch(input, init)
  }) as typeof fetch
})
after(async () => { globalThis.fetch = realFetch; delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM; await db.$disconnect?.() })

describe('setting one up', () => {
  it('checked: how often, a first date not in the past and on the 1st to the 28th, lines', async () => {
    const userId = await newCustomer()
    assert.match((await refusal(setUp(userId, { everyMonths: 2 })))!.message, /every 1, 3, 6 or 12 months/)
    assert.match((await refusal(setUp(userId, { startOn: ymd(new Date(Date.now() - 3 * DAY)) })))!.message, /cannot be in the past/)
    assert.match((await refusal(setUp(userId, { startOn: '2027-01-30' })))!.message, /1st to the 28th/)
    assert.match((await refusal(setUp(userId, { startOn: '' })))!.message, /Enter the first invoice date/)
    assert.match((await refusal(setUp(userId, { lines: [] })))!.message, /at least one line/)
    const r = await setUp(userId)
    assert.deepEqual([r.status, r.total, r.everyMonths, r.issuedCount], ['active', 3000, 1, 0])
    assert.equal(await db.customerAccountEntry.count({ where: { userId } }), 0, 'a plan owes nothing')
  })
})

describe('the morning run', () => {
  it('on its day: one ordinary invoice dated that day, emailed with its link; the next date moves on a month', async () => {
    const userId = await newCustomer()
    const r = await setUp(userId)
    outbox.length = 0
    assert.equal((await rep.issueDueRepeatInvoices(new Date(Date.now() - DAY), SITE, [r.id])).issued, 0, 'not before its day')
    const day = new Date(r.nextOn.getTime() + 6 * 3_600_000)
    const res = await rep.issueDueRepeatInvoices(day, SITE, [r.id])
    assert.deepEqual([res.issued, res.emailed], [1, 1])
    const [inv] = await invoicesOf(userId)
    assert.deepEqual([inv.total, ymd(inv.issuedOn), inv.clientRef], [3000, ymd(r.nextOn), `repeat:${r.id}:${ymd(r.nextOn)}`])
    assert.equal((await db.customerAccountEntry.findFirst({ where: { invoiceId: inv.id } })).amount, 3000)
    assert.equal(outbox.length, 1)
    assert.match(outbox[0].subject, new RegExp(`^Invoice ${inv.number} from `))
    assert.ok(outbox[0].text.includes(`${SITE}/bill/${inv.id}/`), 'with the pay link')
    const after = await db.repeatInvoice.findUnique({ where: { id: r.id } })
    assert.equal(ymd(after.nextOn), ymd(new Date(Date.UTC(r.nextOn.getUTCFullYear(), r.nextOn.getUTCMonth() + 1, r.dayOfMonth))))
    assert.deepEqual([after.issuedCount, after.lastInvoiceId], [1, inv.id])
    // The same morning again: nothing more.
    assert.equal((await rep.issueDueRepeatInvoices(day, SITE, [r.id])).issued, 0)
    assert.equal((await invoicesOf(userId)).length, 1)
  })

  it('two runs at once make one invoice', async () => {
    const userId = await newCustomer()
    const r = await setUp(userId, { sendEmail: false })
    const day = new Date(r.nextOn.getTime() + 3_600_000)
    const [a, b] = await Promise.all([rep.issueDueRepeatInvoices(day, SITE, [r.id]), rep.issueDueRepeatInvoices(day, SITE, [r.id])])
    assert.equal(a.issued + b.issued, 1)
    assert.equal((await invoicesOf(userId)).length, 1)
  })

  it('missed days are caught up one invoice per morning; a last date ends it', async () => {
    const userId = await newCustomer()
    const r = await setUp(userId, { sendEmail: false })
    const lastOn = ymd(new Date(Date.UTC(r.nextOn.getUTCFullYear(), r.nextOn.getUTCMonth() + 1, r.dayOfMonth)))
    await db.$executeRaw`UPDATE "RepeatInvoice" SET "endOn" = ${new Date(`${lastOn}T00:00:00Z`)} WHERE "id" = ${r.id}`
    const late = new Date(r.nextOn.getTime() + 70 * DAY)
    assert.equal((await rep.issueDueRepeatInvoices(late, SITE, [r.id])).issued, 1)
    const second = await rep.issueDueRepeatInvoices(late, SITE, [r.id])
    assert.deepEqual([second.issued, second.ended], [1, 1])
    assert.deepEqual((await invoicesOf(userId)).map((i: any) => ymd(i.issuedOn)), [ymd(r.nextOn), lastOn])
    assert.equal((await db.repeatInvoice.findUnique({ where: { id: r.id } })).status, 'ended')
    assert.equal((await rep.issueDueRepeatInvoices(new Date(late.getTime() + 60 * DAY), SITE, [r.id])).issued, 0)
  })

  it('paused: skipped; resumed late: the next scheduled day from today; ended: final', async () => {
    const userId = await newCustomer()
    const r = await setUp(userId, { sendEmail: false })
    await rep.setRepeatStatus(actor, r.id, 'paused')
    assert.equal((await rep.issueDueRepeatInvoices(new Date(r.nextOn.getTime() + 40 * DAY), SITE, [r.id])).issued, 0)
    const resumed = await rep.setRepeatStatus(actor, r.id, 'active', new Date(r.nextOn.getTime() + 40 * DAY))
    assert.ok(resumed.nextOn.getTime() >= r.nextOn.getTime() + 40 * DAY - DAY, 'missed dates are skipped')
    assert.equal(resumed.nextOn.getUTCDate(), r.dayOfMonth)
    await rep.setRepeatStatus(actor, r.id, 'ended')
    assert.match((await refusal(rep.setRepeatStatus(actor, r.id, 'active')))!.message, /has ended/)
    assert.equal(await db.auditLog.count({ where: { entityId: r.id, action: { in: ['receivables.repeat_created', 'receivables.repeat_paused', 'receivables.repeat_resumed', 'receivables.repeat_ended'] } } }), 4)
  })

  it('a month whose books are closed: no invoice, the reason kept on the repeat, tried again', async () => {
    const userId = await newCustomer()
    // A month far ahead, so closing it can't refuse what other test files post today.
    const r = await setUp(userId, { sendEmail: false, startOn: startIn(300) })
    const month = ymd(r.nextOn).slice(0, 7)
    const existing = await db.accountingPeriodClose.findUnique({ where: { month } })
    if (!existing) await db.accountingPeriodClose.create({ data: { month, closedById: actor.id } })
    try {
      const res = await rep.issueDueRepeatInvoices(new Date(r.nextOn.getTime() + 3_600_000), SITE, [r.id])
      assert.deepEqual([res.issued, res.failed], [0, 1])
      assert.match((await db.repeatInvoice.findUnique({ where: { id: r.id } })).lastError, /are closed/)
    } finally { if (!existing) await db.accountingPeriodClose.deleteMany({ where: { month } }) }
    assert.equal((await rep.issueDueRepeatInvoices(new Date(r.nextOn.getTime() + 3_600_000), SITE, [r.id])).issued, 1)
    assert.equal((await db.repeatInvoice.findUnique({ where: { id: r.id } })).lastError, null)
  })

  it('the database keeps the plan: no deleting, amount and schedule fixed, ended stays ended', async () => {
    const userId = await newCustomer()
    const r = await setUp(userId)
    await assert.rejects(db.repeatInvoice.delete({ where: { id: r.id } }), /never deleted/)
    await assert.rejects(db.repeatInvoice.update({ where: { id: r.id }, data: { total: 1 } }), /cannot change/)
    await assert.rejects(db.repeatInvoiceLine.update({ where: { id: r.lines[0].id }, data: { unitPrice: 1 } }), /cannot be changed/)
    await rep.setRepeatStatus(actor, r.id, 'ended')
    await assert.rejects(db.repeatInvoice.update({ where: { id: r.id }, data: { status: 'active' } }), /stays ended/)
  })
})
