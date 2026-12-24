import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Set up the books (lib/books-setup.ts, docs/books-setup-2026-12.md) on a real PostgreSQL: the opening entry, a change
// posting only the difference, a new start day moving the whole entry, and the refusals. Puts the setting back after.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/books-setup.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `BS${Date.now().toString(36)}`
const d1 = `2005-0${1 + (Date.now() % 8)}-1${Date.now() % 9}`, d2 = `2005-12-2${Date.now() % 9}`
let db: any, setup: typeof import('@/lib/books-setup')
let actor = { id: '' }
let saved: string | null = null
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e) } } }
const net = async (key: string) => Object.fromEntries((await db.$queryRawUnsafe(`SELECT a."systemKey" k, sum(l.debit - l.credit)::int net FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e."documentKey" = $1 GROUP BY 1`, key)).filter((r: any) => r.net !== 0).map((r: any) => [r.k, r.net]))

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  setup = await import('@/lib/books-setup')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Setup test', role: 'SUPER_ADMIN', passwordHash: 'x' } })).id }
  saved = (await db.setting.findUnique({ where: { key: setup.OPENING_KEY } }))?.value ?? null
  await db.setting.deleteMany({ where: { key: setup.OPENING_KEY } })
})
after(async () => {
  // Reverse what this test posted, and put back whatever opening was there.
  await setup.saveOpening(actor, { date: d2, bank: 0, cash: 0, stock: 0 }).catch(() => undefined)
  await db.setting.deleteMany({ where: { key: setup.OPENING_KEY } })
  if (saved) await db.setting.create({ data: { key: setup.OPENING_KEY, value: saved } })
})

describe('opening balances', () => {
  it('saved: one entry on the start day, against the owner\'s equity, logged', async () => {
    const r = await setup.saveOpening(actor, { date: d1, bank: 500000, cash: 20000, stock: 300000 })
    assert.match(r.entry!, /^JE-\d{6}$/)
    assert.deepEqual(await net(`opening:${d1}`), { bank: 500000, cash: 20000, stock: 300000, equity: -820000 })
    const je = await db.journalEntry.findUnique({ where: { number: r.entry } })
    assert.equal(je.date.toISOString().slice(0, 10), d1)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'accounting.opening_saved', actorId: actor.id } }))
    assert.equal((await setup.loadSetup()).opening?.bank, 500000)
  })
  it('a correction posts only the difference; saving the same again posts nothing', async () => {
    await setup.saveOpening(actor, { date: d1, bank: 450000, cash: 20000, stock: 300000 })
    assert.deepEqual(await net(`opening:${d1}`), { bank: 450000, cash: 20000, stock: 300000, equity: -770000 })
    assert.equal((await setup.saveOpening(actor, { date: d1, bank: 450000, cash: 20000, stock: 300000 })).entry, null)
  })
  it('a new start day moves the whole entry', async () => {
    await setup.saveOpening(actor, { date: d2, bank: 450000, cash: 20000, stock: 300000 })
    assert.deepEqual(await net(`opening:${d1}`), {})
    assert.deepEqual(await net(`opening:${d2}`), { bank: 450000, cash: 20000, stock: 300000, equity: -770000 })
  })
  it('refuses a future day, negative cash or stock, and an amount that is not one', async () => {
    assert.match((await refusal(setup.saveOpening(actor, { date: '2099-01-01', bank: 1 })))!.message, /future/)
    assert.match((await refusal(setup.saveOpening(actor, { date: d2, cash: -1 })))!.message, /cash on hand/)
    assert.match((await refusal(setup.saveOpening(actor, { date: d2, stock: 1.5 })))!.message, /stock value/)
  })
})
