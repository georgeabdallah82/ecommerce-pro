import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Quotes that become invoices, on a real PostgreSQL (docs/customer-quotes-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `QT${Date.now()}`
const SITE = 'http://127.0.0.1:8787'
let db: any, qs: typeof import('@/lib/quotes-server'), access: typeof import('@/lib/invoice-access'), route: typeof import('@/app/quote/[id]/[token]/route')
let actor: { id: string }
let n = 0
const DAY = 86_400_000
const newCustomer = async () => (await db.user.create({ data: { email: `${stamp.toLowerCase()}${++n}@example.com`, name: `Quoted ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
const today = () => new Date().toISOString().slice(0, 10)
const newQuote = async (userId: string, extra: Record<string, unknown> = {}) => qs.createQuote(actor, { userId, issuedOn: today(), lines: [{ description: 'Tea boxes', quantity: 3, unitPrice: 2000 }, { description: 'Delivery', quantity: 1, unitPrice: 500 }], ...extra })
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
const post = (q: { id: string }, body: Record<string, string>, token = access.quoteViewToken(q.id)) =>
  route.POST(new Request(`${SITE}/quote/${q.id}/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': `10.6.${n % 250}.${++n % 250}` }, body: new URLSearchParams(body).toString() }), { params: Promise.resolve({ id: q.id, token }) })
const get = (q: { id: string }, token = access.quoteViewToken(q.id), query = '') => route.GET(new Request(`${SITE}/quote/${q.id}/${token}${query}`), { params: Promise.resolve({ id: q.id, token }) })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  qs = await import('@/lib/quotes-server'); access = await import('@/lib/invoice-access')
  route = await import('@/app/quote/[id]/[token]/route')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Quotes test', role: 'ADMIN', passwordHash: 'x' } })).id }
})

describe('quotes', () => {
  it('a quote gets the next number, its lines and total, 14 days by default; it owes nothing', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    assert.match(q.number, /^Q-\d{5}$/)
    assert.equal(q.total, 6500)
    assert.equal(q.lines.length, 2)
    assert.equal(Math.round((q.validUntil.getTime() - q.issuedOn.getTime()) / DAY), 14)
    assert.equal(await db.customerAccountEntry.count({ where: { userId } }), 0)
    assert.equal(await db.auditLog.count({ where: { entityId: q.id, action: 'receivables.quote_created' } }), 1)
    const again = await qs.createQuote(actor, { userId, issuedOn: today(), clientRef: `${stamp}-retry`, lines: [{ description: 'X', quantity: 1, unitPrice: 100 }] })
    const replay = await qs.createQuote(actor, { userId, issuedOn: today(), clientRef: `${stamp}-retry`, lines: [{ description: 'X', quantity: 1, unitPrice: 100 }] })
    assert.equal(replay.id, again.id, 'a retried save makes one quote')
  })

  it('the customer accepts from the link: one invoice with the same lines, owed from today; they land on it', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    const page = await get(q)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<h1>QUOTE<\/h1>/)
    assert.match(html, /<button class="pay" type="submit">Accept quote \(USD 65\.00\)<\/button>/)
    assert.match(page.headers.get('content-security-policy')!, /form-action 'self'/)
    const res = await post(q, { action: 'accept' })
    assert.equal(res.status, 303)
    const saved = await db.customerQuote.findUnique({ where: { id: q.id } })
    assert.equal(saved.status, 'ACCEPTED')
    const inv = await db.customerInvoice.findUnique({ where: { id: saved.invoiceId }, include: { lines: true } })
    assert.equal(res.headers.get('location'), `/bill/${inv.id}/${access.invoiceViewToken(inv.id)}`, 'relative: the customer stays on their address')
    assert.equal(inv.total, 6500)
    assert.deepEqual(inv.lines.map((l: any) => [l.description, l.quantity, l.unitPrice]).sort(), [['Delivery', 1, 500], ['Tea boxes', 3, 2000]])
    assert.equal(inv.reference, q.number)
    assert.equal(inv.clientRef, `quote:${q.id}`)
    assert.equal(inv.issuedOn.toISOString().slice(0, 10), today())
    assert.equal((await db.customerAccountEntry.findFirst({ where: { invoiceId: inv.id, type: 'CHARGE' } })).amount, 6500)
    // Pressed twice: the same invoice.
    const twice = await post(q, { action: 'accept' })
    assert.equal(twice.headers.get('location'), res.headers.get('location'))
    assert.equal(await db.customerInvoice.count({ where: { clientRef: `quote:${q.id}` } }), 1)
    const log = await db.auditLog.findFirst({ where: { entityId: q.id, action: 'receivables.quote_accepted' } })
    assert.equal(JSON.parse(log.metadataJson).by, 'customer')
    // The accepted copy links to the invoice and offers no buttons.
    const after = await (await get(q)).text()
    assert.match(after, /Accepted\. <a href="\/bill\//)
    assert.doesNotMatch(after, /Accept quote/)
  })

  it('two accepts at the same moment make one invoice', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    const [a, b] = await Promise.all([qs.acceptQuote(q.id, null), qs.acceptQuote(q.id, actor)])
    assert.equal(a.invoice.id, b.invoice.id)
    assert.equal(await db.customerInvoice.count({ where: { clientRef: `quote:${q.id}` } }), 1)
  })

  it('the customer declines with a reason; it can no longer be accepted', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    const res = await post(q, { action: 'decline', reason: 'Found it cheaper' })
    assert.match(res.headers.get('location')!, /\?done=declined$/)
    const saved = await db.customerQuote.findUnique({ where: { id: q.id } })
    assert.deepEqual([saved.status, saved.declineReason], ['DECLINED', 'Found it cheaper'])
    assert.match((await post(q, { action: 'accept' })).headers.get('location')!, /\?done=closed$/)
    assert.equal((await refusal(qs.acceptQuote(q.id, actor)))?.code, 'QUOTE_DECLINED')
  })

  it('expired: the customer can\'t accept; staff can still turn it into an invoice', async () => {
    const userId = await newCustomer()
    const past = new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10)
    const q = await newQuote(userId, { issuedOn: past, validUntil: new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10) })
    assert.match((await post(q, { action: 'accept' })).headers.get('location')!, /\?done=expired$/)
    assert.doesNotMatch(await (await get(q)).text(), /Accept quote/)
    const r = await qs.acceptQuote(q.id, actor)
    assert.equal(r.quote.status, 'ACCEPTED')
    assert.equal(JSON.parse((await db.auditLog.findFirst({ where: { entityId: q.id, action: 'receivables.quote_accepted' } })).metadataJson).expired, true)
  })

  it('cancelled by staff (with a reason): the link shows it, nothing can answer it', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    assert.match((await refusal(qs.cancelQuote(actor, q.id, '')))!.message, /Say why/)
    await qs.cancelQuote(actor, q.id, 'Price changed')
    assert.match(await (await get(q)).text(), /class="status void">CANCELLED/)
    assert.equal((await refusal(qs.acceptQuote(q.id, actor)))?.code, 'QUOTE_CANCELLED')
    assert.equal((await refusal(qs.cancelQuote(actor, q.id, 'again')))?.code, 'QUOTE_CLOSED')
  })

  it('a wrong code is "not found", for viewing and answering', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    assert.equal((await get(q, 'z'.repeat(32))).status, 404)
    assert.equal((await post(q, { action: 'accept' }, 'z'.repeat(32))).status, 404)
    assert.equal((await db.customerQuote.findUnique({ where: { id: q.id } })).status, 'OPEN')
    assert.equal((await get(q, access.invoiceViewToken(q.id))).status, 404, 'an invoice code for the same id opens nothing')
  })

  it('the database keeps the rules: no deleting, lines and amounts fixed, an answer is final', async () => {
    const userId = await newCustomer()
    const q = await newQuote(userId)
    await assert.rejects(db.customerQuote.delete({ where: { id: q.id } }), /never deleted/)
    await assert.rejects(db.customerQuoteLine.update({ where: { id: q.lines[0].id }, data: { unitPrice: 1 } }), /cannot be changed/)
    await assert.rejects(db.customerQuote.update({ where: { id: q.id }, data: { total: 1 } }), /cannot change/)
    await qs.declineQuote(q.id, null)
    await assert.rejects(db.customerQuote.update({ where: { id: q.id }, data: { status: 'OPEN' } }), /already answered/)
  })
})
