import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Bank reconciliation (lib/bank-server.ts, docs/erp-bank-reconciliation-2026-12.md), on a real PostgreSQL: importing
// (twice adds nothing), suggested and hand matches, explaining a line into the books, the database's own rules, and
// reconciling up to a day (and taking it back). The bank account is shared by the whole database, so this works in a
// past year of its own and puts back what it changed.
//   NEON_DATABASE_URL=postgresql://… npx tsx --test tests/db/bank-reconciliation.dbtest.ts
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `BANK${Date.now().toString(36)}`
const Y = String(2003 + (Date.now() % 15)) // a past year no other test writes bank lines in
const d = (md: string) => `${Y}-${md}`
// This run's own transfer amount: book entries are never deleted, so an earlier run's $250 left in the same year would
// make the automatic match rightly ambiguous. A different amount each run keeps runs apart.
const IN = 25000 + 1 + (Date.now() % 997)
let db: any, bank: typeof import('@/lib/bank-server'), books: typeof import('@/lib/accounting-server')
let actor = { id: '' }, acct: Record<string, string> = {}
const reconciledHere: string[] = []
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e: any) { return { message: String(e?.message || e), status: e?.status, code: e?.code } } }
// A book entry on the bank: + money in (from the owner), - money out (a running cost).
const bookLine = async (date: string, amount: number, memo: string) => {
  const e = await books.createManualEntry(actor, { date, memo: `${stamp} ${memo}`, lines: amount > 0
    ? [{ accountId: acct.bank, debit: amount }, { accountId: acct.equity, credit: amount }]
    : [{ accountId: acct.running_costs, debit: -amount }, { accountId: acct.bank, credit: -amount }] })
  return (await db.journalLine.findFirst({ where: { entryId: e.id, accountId: acct.bank } })).id as string
}
const lineBy = (description: string) => db.bankStatementLine.findFirst({ where: { description: { contains: `${stamp} ${description}` } }, include: { matches: true } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  bank = await import('@/lib/bank-server'); books = await import('@/lib/accounting-server')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Bank test', role: 'SUPER_ADMIN', passwordHash: 'x' } })).id }
  for (const a of await db.ledgerAccount.findMany({ where: { systemKey: { not: null } } })) acct[a.systemKey] = a.id
})

after(async () => {
  for (const id of reconciledHere.reverse()) await db.bankReconciliation.deleteMany({ where: { id } }).catch(() => undefined)
  const mine = await db.bankStatementLine.findMany({ where: { description: { contains: stamp } }, select: { id: true } })
  const ids = mine.map((l: any) => l.id)
  if (ids.length) { await db.bankMatch.deleteMany({ where: { statementLineId: { in: ids } } }); await db.bankStatementLine.deleteMany({ where: { id: { in: ids } } }) }
})

const CSV = () => ['Date,Details,Reference,Debit,Credit', `02/03/${Y},${stamp} OWNER TRANSFER,T1,,${(IN / 100).toFixed(2)}`, `05/03/${Y},${stamp} RENT AND POWER,,10.00,`, `06/03/${Y},"${stamp} BANK FEE, MONTHLY",,5.00,`].join('\n')

describe('importing', () => {
  it('a preview adds nothing; the import adds the lines; the same file again adds none', async () => {
    const dry = await bank.importStatement(actor, { text: CSV(), fileName: 'march.csv', dateOrder: 'dmy', dryRun: true })
    assert.deepEqual([dry.added, dry.moneyIn, dry.moneyOut, dry.from, dry.to], [3, IN, 1500, d('03-02'), d('03-06')])
    assert.equal(await db.bankStatementLine.count({ where: { description: { contains: stamp } } }), 0)
    const done = await bank.importStatement(actor, { text: CSV(), fileName: 'march.csv', dateOrder: 'dmy' })
    assert.equal(done.added, 3)
    const again = await bank.importStatement(actor, { text: CSV(), fileName: 'march.csv', dateOrder: 'dmy' })
    assert.deepEqual([again.added, again.already], [0, 3])
    assert.ok(await db.auditLog.findFirst({ where: { action: 'bank.statement_imported', metadataJson: { contains: 'march.csv' } } }))
  })

  it('a line dated in the future (the wrong date order) is refused with a reason', async () => {
    const r = await refusal(bank.importStatement(actor, { text: `Date,Details,Amount\n01/12/2099,${stamp} X,1.00`, dateOrder: 'dmy' }))
    assert.match(r!.message, /in the future/)
  })
})

describe('matching', () => {
  it('a line with exactly one book entry for its amount nearby is matched automatically', async () => {
    const transfer = await bookLine(d('03-01'), IN, 'owner money in')
    const r = await bank.autoMatch(actor)
    assert.ok(r.matched >= 1)
    const line = await lineBy('OWNER TRANSFER')
    assert.deepEqual(line.matches.map((m: any) => m.journalLineId), [transfer])
  })

  it('one statement line can be two book entries; more than the line is refused', async () => {
    const a = await bookLine(d('03-04'), -600, 'rent'), b = await bookLine(d('03-04'), -400, 'power'), c = await bookLine(d('03-04'), -300, 'extra')
    const line = await lineBy('RENT AND POWER')
    const over = await refusal(bank.matchLine(actor, line.id, [a, b, c]))
    assert.match(over!.message, /add up to -\$13\.00; the line has -\$10\.00 left/)
    assert.equal((await bank.matchLine(actor, line.id, [a])).left, -400)
    assert.equal((await bank.matchLine(actor, line.id, [b])).left, 0)
    const again = await refusal(bank.matchLine(actor, (await lineBy('BANK FEE')).id, [a]))
    assert.match(again!.message, /already matched/)
  })

  it('the database refuses a book line from another account, or for a different amount', async () => {
    const line = await lineBy('BANK FEE')
    const other = await db.journalLine.findFirst({ where: { accountId: acct.equity, credit: IN, entry: { memo: { contains: stamp } } } })
    assert.match((await refusal(db.bankMatch.create({ data: { statementLineId: line.id, journalLineId: other.id, amount: -500 } })))!.message, /not on this account/)
  })

  it('explaining a line enters it in the books on its date and matches it', async () => {
    const line = await lineBy('BANK FEE')
    const { entry } = await bank.explainLine(actor, { statementLineId: line.id, accountId: acct.bank_charges, memo: 'Monthly fee' })
    const je = await db.journalEntry.findUnique({ where: { number: entry }, include: { lines: true } })
    assert.equal(je.date.toISOString().slice(0, 10), d('03-06'))
    assert.equal(je.source, 'bank')
    assert.deepEqual(je.lines.map((l: any) => [l.accountId, l.debit, l.credit]).sort(), [[acct.bank, 0, 500], [acct.bank_charges, 500, 0]].sort())
    const after = await lineBy('BANK FEE')
    assert.equal(after.matches.reduce((n: number, m: any) => n + m.amount, 0), -500)
    assert.equal(after.matches[0].explained, true)
  })

  it('a line with matches cannot be deleted; a stray line can', async () => {
    assert.match((await refusal(bank.deleteLine(actor, (await lineBy('RENT AND POWER')).id)))!.message, /with matches cannot be deleted/)
    const stray = await bank.addLine(actor, { date: d('03-07'), description: `${stamp} typed by mistake`, amount: -100 })
    await bank.deleteLine(actor, stray.id)
    assert.equal(await db.bankStatementLine.count({ where: { id: stray.id } }), 0)
  })
})

describe('reconciling', () => {
  it('refuses a balance that does not meet the books, and a day with lines still to match', async () => {
    const stray = await bank.addLine(actor, { date: d('03-08'), description: `${stamp} unmatched`, amount: 700 })
    const c = await bank.checkReconciliation({ throughDate: d('03-31'), statementBalance: 0 })
    assert.equal(c.unmatchedStatementLines >= 1, true)
    assert.equal((await refusal(bank.reconcile(actor, { throughDate: d('03-31'), statementBalance: c.expected })))?.code, 'UNMATCHED')
    await bank.deleteLine(actor, stray.id)
    const ok = await bank.checkReconciliation({ throughDate: d('03-31'), statementBalance: 0 })
    assert.equal(ok.unmatchedStatementLines, 0)
    assert.equal((await refusal(bank.reconcile(actor, { throughDate: d('03-31'), statementBalance: ok.expected + 1 })))?.code, 'DIFFERENCE')
  })

  it('reconciled up to a day: lines and matches up to it are locked; only forward; the latest can be taken back', async () => {
    const ok = await bank.checkReconciliation({ throughDate: d('03-31'), statementBalance: 0 })
    const rec = await bank.reconcile(actor, { throughDate: d('03-31'), statementBalance: ok.expected })
    reconciledHere.push(rec.id)
    assert.equal(rec.statementBalance, ok.expected)
    assert.match((await refusal(bank.addLine(actor, { date: d('03-15'), description: `${stamp} late`, amount: 100 })))!.message, /reconciled up to/)
    assert.match((await refusal(bank.unmatchLine(actor, (await lineBy('RENT AND POWER')).id)))!.message, /reconciled up to/)
    assert.equal((await refusal(bank.reconcile(actor, { throughDate: d('03-20'), statementBalance: 0 })))?.status, 409)
    assert.match((await refusal(db.bankReconciliation.update({ where: { id: rec.id }, data: { statementBalance: 1 } })))!.message, /cannot change/)
    await bank.undoReconciliation(actor)
    reconciledHere.pop()
    assert.equal(await db.bankReconciliation.count({ where: { id: rec.id } }), 0)
    assert.ok(await db.auditLog.findFirst({ where: { action: 'bank.reconciliation_undone', entityId: rec.id } }))
  })

  it('unmatching an explained line takes the explanation back on its own date', async () => {
    const line = await lineBy('BANK FEE')
    const entryId = (await db.journalLine.findUnique({ where: { id: line.matches[0].journalLineId } })).entryId
    await bank.unmatchLine(actor, line.id)
    const original = await db.journalEntry.findUnique({ where: { id: entryId } })
    const reversal = await db.journalEntry.findFirst({ where: { documentKey: `${original.documentKey}:reversal` }, include: { lines: true } })
    assert.ok(reversal)
    assert.equal(reversal.date.toISOString().slice(0, 10), d('03-06'))
    const net = reversal.lines.find((l: any) => l.accountId === acct.bank_charges)
    assert.deepEqual([net.debit, net.credit], [0, 500])
    // Neither the explanation nor its reversal is left as a book line waiting for the bank.
    const open = (await bank.loadBank()).bookOpen.map(b => b.id)
    assert.equal(open.includes(line.matches[0].journalLineId), false)
  })
})
