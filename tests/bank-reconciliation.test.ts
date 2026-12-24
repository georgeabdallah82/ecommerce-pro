import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { findColumns, fingerprints, parseAmount, parseCsv, parseDate, readStatement, reconcileCheck, suggestMatches } from '@/lib/bank-statement'

// Bank reconciliation, the arithmetic and the wiring (docs/erp-bank-reconciliation-2026-12.md).
describe('reading a bank CSV', () => {
  it('quotes, doubled quotes, commas and line breaks inside quotes; semicolon files', () => {
    assert.deepEqual(parseCsv('a,"b, c","say ""hi""","two\nlines"\r\n1,2,3,4\n'), [['a', 'b, c', 'say "hi"', 'two\nlines'], ['1', '2', '3', '4']])
    assert.deepEqual(parseCsv('\uFEFFDate;Amount\n01/12/2026;12,50'), [['Date', 'Amount'], ['01/12/2026', '12,50']])
  })

  it('amounts the way banks write them', () => {
    const cases: [string, number | null][] = [['1,234.50', 123450], ['-12', -1200], ['(12.00)', -1200], ['12.00 DR', -1200], ['12.00 CR', 1200], ['$ 5.5', 550], ['1.234,56', 123456], ['12,50', 1250], ['12-', -1200], ['abc', null], ['', null], ['1.2.3', null]]
    for (const [raw, want] of cases) assert.equal(parseAmount(raw), want, raw)
  })

  it('dates in the order chosen, and nothing that is not a real day', () => {
    assert.equal(parseDate('24/12/2026', 'dmy'), '2026-12-24')
    assert.equal(parseDate('12/24/2026', 'mdy'), '2026-12-24')
    assert.equal(parseDate('2026-12-24 10:30', 'ymd'), '2026-12-24')
    assert.equal(parseDate('5.1.26', 'dmy'), '2026-01-05')
    assert.equal(parseDate('31/02/2026', 'dmy'), null)
    assert.equal(parseDate('12/24/2026', 'dmy'), null)
    assert.equal(parseDate('yesterday', 'dmy'), null)
  })

  it('finds the columns by their headings: one amount, or money out and money in', () => {
    assert.deepEqual(findColumns(['Transaction Date', 'Description', 'Reference', 'Amount']), { date: 0, description: 1, reference: 2, amount: 3, out: -1, in: -1 })
    const c = findColumns(['Date', 'Details', 'Debit', 'Credit', 'Balance'])!
    assert.deepEqual([c.date, c.description, c.out, c.in], [0, 1, 2, 3])
    assert.equal(findColumns(['Name', 'Value']), null)
  })

  it('reads a whole statement: skips the title rows above the headings and the balance rows, reports bad rows', () => {
    const csv = ['Account 0012345,,,,', 'Period 01/12/2026 - 24/12/2026,,,,', 'Date,Details,Debit,Credit,Balance', 'Opening balance,,,,1000.00',
      '02/12/2026,TRANSFER FROM CUSTOMER,,250.00,1250.00', '03/12/2026,"BANK FEE, MONTHLY",5.00,,1245.00', '04/13/2026,BAD DATE,1.00,,', '05/12/2026,COFFEE,x,,'].join('\n')
    const r = readStatement(csv, 'dmy')
    assert.deepEqual(r.lines, [
      { date: '2026-12-02', description: 'TRANSFER FROM CUSTOMER', reference: null, amount: 25000 },
      { date: '2026-12-03', description: 'BANK FEE, MONTHLY', reference: null, amount: -500 },
    ])
    assert.equal(r.errorCount, 2)
    assert.match(r.errors[0], /^Row 7: /)
  })

  it('a file over 1 MB, or with no heading row, is refused with a reason', () => {
    assert.match(readStatement('x'.repeat(1_000_001), 'dmy').errors[0], /larger than 1 MB/)
    assert.match(readStatement('a,b\n1,2', 'dmy').errors[0], /No heading row/)
  })
})

describe('importing twice adds nothing', () => {
  it('the same line twice in one file stays two; the same file again has the same fingerprints', () => {
    const lines = [{ date: '2026-12-02', description: 'Coffee', reference: null, amount: -300 }, { date: '2026-12-02', description: 'Coffee', reference: null, amount: -300 }]
    const a = fingerprints('bank', lines), b = fingerprints('bank', lines)
    assert.equal(new Set(a).size, 2)
    assert.deepEqual(a, b)
  })
})

describe('suggested matches', () => {
  it('only pairs that can be nothing else: same amount, within a week, one candidate each way', () => {
    const st = [{ id: 's1', date: '2026-12-02', amount: 25000 }, { id: 's2', date: '2026-12-03', amount: -500 }, { id: 's3', date: '2026-12-05', amount: -1000 }, { id: 's4', date: '2026-12-06', amount: -1000 }]
    const bk = [{ id: 'b1', date: '2026-11-30', amount: 25000 }, { id: 'b2', date: '2026-11-20', amount: -500 }, { id: 'b3', date: '2026-12-05', amount: -1000 }]
    assert.deepEqual(suggestMatches(st, bk), [{ statementLineId: 's1', journalLineId: 'b1' }])
  })
})

describe('the reconciliation check', () => {
  it('statement balance = books less what the bank had not shown; every line matched', () => {
    assert.deepEqual(reconcileCheck({ statementBalance: 120000, bookBalance: 100000, outstanding: -20000, unmatchedStatementLines: 0 }), { expected: 120000, difference: 0, ok: true })
    assert.equal(reconcileCheck({ statementBalance: 120000, bookBalance: 100000, outstanding: -20000, unmatchedStatementLines: 1 }).ok, false)
    assert.equal(reconcileCheck({ statementBalance: 119900, bookBalance: 100000, outstanding: -20000, unmatchedStatementLines: 0 }).difference, -100)
  })
})

describe('who may do what, and the database rules', () => {
  const route = readFileSync('app/api/admin/bank/route.ts', 'utf8')
  it('reading needs the books; changing needs managing them; posting to the books (explain) and taking back a reconciliation ask for the password again', () => {
    assert.match(route, /export async function GET[\s\S]*?requirePermission\('accounting\.view'\)/)
    assert.match(route, /export async function POST[\s\S]*?requirePermission\('accounting\.manage'\)/)
    assert.match(route, /case 'explain':\s*await assertRecentSignIn\(actor\)/)
    assert.match(route, /case 'unmatch':\s*if \(await db\.bankMatch\.findFirst\(\{ where: \{ statementLineId: [^}]*explained: true \}[^\n]*await assertRecentSignIn\(actor\)/)
    assert.match(route, /case 'undo-reconcile': \{\s*const owner = await requirePermission\('accounting\.reopen'\)\s*await assertRecentSignIn\(owner\)/)
  })
  const sql = readFileSync('prisma/migrations/20261224180000_erp_bank_reconciliation/migration.sql', 'utf8')
  it('is additive', () => {
    assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN)\b/i)
    assert.doesNotMatch(sql, /\bALTER\s+COLUMN\b/i)
    assert.doesNotMatch(sql, /^\s*(DELETE\s+FROM|UPDATE\s+")/im)
  })
  it('guards lines, matches and reconciliations in the database', () => {
    for (const t of ['BankStatementLine_rules', 'BankStatementLine_open_period', 'BankMatch_rules', 'BankReconciliation_rules']) assert.match(sql, new RegExp(`CREATE TRIGGER "${t}"`), t)
    assert.match(sql, /That book line is not on this account/)
    assert.match(sql, /would add up to more than the statement line/)
    assert.match(sql, /Only the latest bank reconciliation can be taken back/)
    assert.match(sql, /'acct_bankfees', '6600', 'Bank charges', 'EXPENSE', 'bank_charges'/)
  })
})
