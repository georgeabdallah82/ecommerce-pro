import type { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { lockLedger } from '@/lib/accounting-sync'
import { MAX_LINE_AMOUNT, fingerprints, readStatement, reconcileCheck, suggestMatches, type DateOrder } from '@/lib/bank-statement'

// Bank reconciliation, the database side (docs/erp-bank-reconciliation-2026-12.md). Every write takes the bank lock
// first (and the ledger lock when it posts an entry), so two people matching at once are taken one after the other,
// and writes its activity log entry in the same transaction. The database checks the rest (migration
// erp_bank_reconciliation): a match is a real book line on the Bank account for its amount, matches never add up to
// more than their statement line, and nothing changes up to the reconciled day.

type Tx = Prisma.TransactionClient
type Actor = { id: string }
const ACCOUNT = 'bank'

const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const validDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const today = () => new Date().toISOString().slice(0, 10)
const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`)
const iso = (d: Date) => d.toISOString().slice(0, 10)
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toFixed(2)}`

const lockBank = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bank:${ACCOUNT}`}))`
const log = (tx: Tx, actorId: string, action: string, entity: string, entityId: string, metadata: unknown) =>
  tx.auditLog.create({ data: { actorId, action, entity, entityId, metadataJson: JSON.stringify(metadata) } })

// Explanations that were taken back (an entry and its reversal) net to nothing: neither is a book line to match.
const NOT_UNDONE = `NOT (e."documentKey" LIKE 'bankline:%' AND (e."documentKey" LIKE '%:reversal' OR EXISTS (SELECT 1 FROM "JournalEntry" r WHERE r."documentKey" = e."documentKey" || ':reversal')))`

type BookRow = { id: string; date: Date; amount: number; memo: string; number: string; source: string }

async function openBookLines(client: Tx | typeof db, opts: { take?: number; from?: string; to?: string } = {}) {
  const rows = await client.$queryRawUnsafe<BookRow[]>(`
    SELECT l."id", e."date", (l."debit" - l."credit")::int AS amount, e."memo", e."number", e."source"
    FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE a."systemKey" = $1 AND NOT EXISTS (SELECT 1 FROM "BankMatch" m WHERE m."journalLineId" = l."id") AND ${NOT_UNDONE}
      AND ($2::date IS NULL OR e."date" >= $2::date) AND ($3::date IS NULL OR e."date" <= $3::date)
    ORDER BY e."date" DESC, e."number" DESC LIMIT $4`, ACCOUNT, opts.from ?? null, opts.to ?? null, opts.take ?? 500)
  return rows.map(r => ({ ...r, date: iso(r.date) }))
}

async function lastReconciliation(client: Tx | typeof db) {
  return client.bankReconciliation.findFirst({ where: { accountKey: ACCOUNT }, orderBy: { throughDate: 'desc' } })
}

// ---------------------------------------------------------------- reading

export async function loadBank() {
  const [currency, last, history, lines, bookOpen, bookTotals, accounts] = await Promise.all([
    getStoreCurrency(),
    lastReconciliation(db),
    db.bankReconciliation.findMany({ where: { accountKey: ACCOUNT }, orderBy: { throughDate: 'desc' }, take: 24 }),
    db.bankStatementLine.findMany({ where: { accountKey: ACCOUNT }, include: { matches: true }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 2000 }),
    openBookLines(db),
    db.$queryRawUnsafe<{ balance: bigint | null; open: bigint | null; openCount: bigint }[]>(`
      SELECT (SELECT sum(l."debit" - l."credit") FROM "JournalLine" l JOIN "LedgerAccount" a ON a."id" = l."accountId" WHERE a."systemKey" = $1) AS balance,
             sum(l."debit" - l."credit") AS open, count(*) AS "openCount"
      FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
      WHERE a."systemKey" = $1 AND NOT EXISTS (SELECT 1 FROM "BankMatch" m WHERE m."journalLineId" = l."id") AND ${NOT_UNDONE}`, ACCOUNT),
    db.ledgerAccount.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, systemKey: true } }),
  ])
  const matchedIds = lines.flatMap(l => l.matches.map(m => m.journalLineId))
  const books = matchedIds.length ? await db.journalLine.findMany({ where: { id: { in: matchedIds } }, select: { id: true, entry: { select: { date: true, memo: true, number: true } } } }) : []
  const book = new Map(books.map(b => [b.id, { date: iso(b.entry.date), memo: b.entry.memo, number: b.entry.number }]))
  const through = last ? iso(last.throughDate) : null
  const view = lines.map(l => {
    const matched = l.matches.reduce((n, m) => n + m.amount, 0)
    return {
      id: l.id, date: iso(l.date), description: l.description, reference: l.reference, amount: l.amount, matched, left: l.amount - matched,
      locked: !!through && iso(l.date) <= through,
      matches: l.matches.map(m => ({ journalLineId: m.journalLineId, amount: m.amount, explained: m.explained, ...book.get(m.journalLineId) })),
    }
  })
  const t = bookTotals[0]
  return {
    currency, accountName: accounts.find(a => a.systemKey === ACCOUNT)?.name ?? 'Bank',
    bookBalance: Number(t?.balance ?? 0),
    open: view.filter(l => l.left !== 0),
    matched: view.filter(l => l.left === 0).slice(0, 200),
    bookOpen, bookOpenCount: Number(t?.openCount ?? 0), bookOpenTotal: Number(t?.open ?? 0),
    last: last ? { throughDate: through, statementBalance: last.statementBalance, bookBalance: last.bookBalance, outstanding: last.outstanding, at: last.createdAt.toISOString() } : null,
    history: history.map(h => ({ id: h.id, throughDate: iso(h.throughDate), statementBalance: h.statementBalance, bookBalance: h.bookBalance, outstanding: h.outstanding, at: h.createdAt.toISOString() })),
    accounts: accounts.filter(a => a.systemKey !== ACCOUNT).map(a => ({ id: a.id, code: a.code, name: a.name, systemKey: a.systemKey })),
  }
}

// Book lines that could be a statement line: open, same direction, within 45 days, nearest amount first.
export async function candidatesFor(statementLineId: unknown) {
  const line = await db.bankStatementLine.findUnique({ where: { id: text(statementLineId, 40) }, include: { matches: true } })
  if (!line) throw userError('Statement line not found.', 404)
  const left = line.amount - line.matches.reduce((n, m) => n + m.amount, 0)
  const d = line.date.getTime(), span = 45 * 86_400_000
  const rows = await openBookLines(db, { from: iso(new Date(d - span)), to: iso(new Date(d + span)), take: 400 })
  return rows.filter(r => Math.sign(r.amount) === Math.sign(left) && Math.abs(r.amount) <= Math.abs(left))
    .sort((a, b) => Math.abs(left - a.amount) - Math.abs(left - b.amount) || Math.abs(Date.parse(a.date) - d) - Math.abs(Date.parse(b.date) - d))
    .slice(0, 60)
}

// ---------------------------------------------------------------- statement lines

export async function importStatement(actor: Actor, input: { text?: unknown; fileName?: unknown; dateOrder?: unknown; dryRun?: unknown }) {
  const order = (['dmy', 'mdy', 'ymd'] as const).find(o => o === input.dateOrder)
  if (!order) throw userError('Choose how the bank writes dates.', 400)
  const raw = typeof input.text === 'string' ? input.text : ''
  if (!raw.trim()) throw userError('Choose the CSV file the bank gave you.', 400)
  const { lines, errors, errorCount = 0 } = readStatement(raw, order as DateOrder)
  if (!lines.length) throw userError(errors[0] || 'No lines with a date and an amount were found in the file.', 400)
  const future = lines.find(l => l.date > today())
  if (future) throw userError(`A line is dated ${future.date}, in the future: check how the bank writes dates.`, 400)
  const keys = fingerprints(ACCOUNT, lines)
  const existing = new Set((await db.bankStatementLine.findMany({ where: { fingerprint: { in: keys } }, select: { fingerprint: true } })).map(r => r.fingerprint))
  const last = await lastReconciliation(db)
  const through = last ? iso(last.throughDate) : null
  const fresh = lines.map((l, i) => ({ ...l, fingerprint: keys[i] })).filter(l => !existing.has(l.fingerprint))
  const tooOld = through ? fresh.filter(l => l.date <= through) : []
  const toAdd = fresh.filter(l => !through || l.date > through)
  const summary = {
    rows: lines.length, added: toAdd.length, already: lines.length - fresh.length, beforeReconciled: tooOld.length, errors, errorCount,
    moneyIn: toAdd.filter(l => l.amount > 0).reduce((n, l) => n + l.amount, 0), moneyOut: toAdd.filter(l => l.amount < 0).reduce((n, l) => n - l.amount, 0),
    from: toAdd.length ? toAdd.reduce((m, l) => l.date < m ? l.date : m, toAdd[0].date) : null, to: toAdd.length ? toAdd.reduce((m, l) => l.date > m ? l.date : m, toAdd[0].date) : null,
    preview: toAdd.slice(0, 8),
  }
  if (input.dryRun || !toAdd.length) return summary
  const currency = await getStoreCurrency()
  const fileName = text(input.fileName, 120) || 'statement.csv'
  await db.$transaction(async tx => {
    await lockBank(tx)
    const imp = await tx.bankStatementImport.create({ data: { accountKey: ACCOUNT, fileName, rows: lines.length, added: 0, createdById: actor.id } })
    const made = await tx.bankStatementLine.createMany({ data: toAdd.map(l => ({ accountKey: ACCOUNT, date: dateOnly(l.date), description: l.description, reference: l.reference, amount: l.amount, currency, importId: imp.id, fingerprint: l.fingerprint, createdById: actor.id })), skipDuplicates: true })
    await tx.bankStatementImport.update({ where: { id: imp.id }, data: { added: made.count } })
    summary.added = made.count
    await log(tx, actor.id, 'bank.statement_imported', 'BankStatementImport', imp.id, { fileName, rows: lines.length, added: made.count, already: summary.already, from: summary.from, to: summary.to })
  })
  return summary
}

// A line typed in (a bank that gives no CSV, or one line missing from it).
export async function addLine(actor: Actor, input: { date?: unknown; description?: unknown; reference?: unknown; amount?: unknown }) {
  if (!validDay(input.date)) throw userError('Choose the date.', 400)
  const date = String(input.date)
  if (date > today()) throw userError('The date cannot be in the future.', 400)
  const description = text(input.description, 200)
  if (description.length < 2) throw userError('Say what the line is (as the statement says it).', 400)
  const amount = Number(input.amount)
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > MAX_LINE_AMOUNT) throw userError('Enter the amount: money in above zero, money out below.', 400)
  const currency = await getStoreCurrency()
  return db.$transaction(async tx => {
    await lockBank(tx)
    const line = await tx.bankStatementLine.create({ data: { accountKey: ACCOUNT, date: dateOnly(date), description, reference: text(input.reference, 60) || null, amount, currency, fingerprint: `typed|${date}|${amount}|${crypto.randomUUID()}`, createdById: actor.id } })
    await log(tx, actor.id, 'bank.line_added', 'BankStatementLine', line.id, { date, amount, description })
    return line
  })
}

export async function deleteLine(actor: Actor, id: unknown) {
  return db.$transaction(async tx => {
    await lockBank(tx)
    const line = await tx.bankStatementLine.findUnique({ where: { id: text(id, 40) } })
    if (!line) throw userError('Statement line not found.', 404)
    await tx.bankStatementLine.delete({ where: { id: line.id } })
    await log(tx, actor.id, 'bank.line_deleted', 'BankStatementLine', line.id, { date: iso(line.date), amount: line.amount, description: line.description })
    return { id: line.id }
  })
}

// ---------------------------------------------------------------- matching

async function insertMatches(tx: Tx, actor: Actor, statementLineId: string, journalLineIds: string[], explained = false) {
  const line = await tx.bankStatementLine.findUnique({ where: { id: statementLineId }, include: { matches: true } })
  if (!line) throw userError('Statement line not found.', 404)
  const ids = [...new Set(journalLineIds)]
  if (!ids.length || ids.length > 100) throw userError('Choose the book entries this line is.', 400)
  const book = await tx.$queryRaw<{ id: string; amount: number }[]>`
    SELECT l."id", (l."debit" - l."credit")::int AS amount FROM "JournalLine" l JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE a."systemKey" = ${ACCOUNT} AND l."id" = ANY(${ids}::text[])`
  if (book.length !== ids.length) throw userError('One of those is not a book entry on the Bank account.', 400)
  if (await tx.bankMatch.findFirst({ where: { journalLineId: { in: ids } }, select: { id: true } })) throw userError('One of those book entries is already matched to another statement line.', 409)
  const left = line.amount - line.matches.reduce((n, m) => n + m.amount, 0)
  const total = book.reduce((n, b) => n + b.amount, 0)
  if (Math.sign(total) !== Math.sign(left) || Math.abs(total) > Math.abs(left)) throw userError(`Those add up to ${money(total)}; the line has ${money(left)} left to match.`, 400)
  await tx.bankMatch.createMany({ data: book.map(b => ({ statementLineId: line.id, journalLineId: b.id, amount: b.amount, explained, createdById: actor.id })) })
  return { line, total, left: left - total }
}

export async function matchLine(actor: Actor, statementLineId: unknown, journalLineIds: unknown) {
  const ids = Array.isArray(journalLineIds) ? journalLineIds.map(v => text(v, 40)).filter(Boolean) : []
  return db.$transaction(async tx => {
    await lockBank(tx)
    const r = await insertMatches(tx, actor, text(statementLineId, 40), ids)
    await log(tx, actor.id, 'bank.matched', 'BankStatementLine', r.line.id, { journalLineIds: ids, total: r.total, left: r.left })
    return { left: r.left }
  })
}

// Every statement line whose only possible partner is one book line (same amount, within a week) and the other way.
export async function autoMatch(actor: Actor) {
  return db.$transaction(async tx => {
    await lockBank(tx)
    const lines = await tx.bankStatementLine.findMany({ where: { accountKey: ACCOUNT, matches: { none: {} } }, select: { id: true, date: true, amount: true } })
    const last = await lastReconciliation(tx)
    const open = lines.filter(l => !last || l.date > last.throughDate).map(l => ({ id: l.id, date: iso(l.date), amount: l.amount }))
    if (!open.length) return { matched: 0 }
    const book = await openBookLines(tx, { take: 5000 })
    const pairs = suggestMatches(open, book)
    for (const p of pairs) await insertMatches(tx, actor, p.statementLineId, [p.journalLineId])
    if (pairs.length) await log(tx, actor.id, 'bank.auto_matched', 'BankStatementLine', pairs[0].statementLineId, { pairs: pairs.length })
    return { matched: pairs.length }
  })
}

// Take a line's matches off. A match made by explaining the line also takes the explanation back: its entry is
// reversed on its own date, so the pair nets to nothing on every day (a month since closed must be reopened first).
export async function unmatchLine(actor: Actor, statementLineId: unknown) {
  return db.$transaction(async tx => {
    await lockBank(tx)
    const line = await tx.bankStatementLine.findUnique({ where: { id: text(statementLineId, 40) }, include: { matches: true } })
    if (!line) throw userError('Statement line not found.', 404)
    if (!line.matches.length) throw userError('Nothing is matched to this line.', 409)
    await tx.bankMatch.deleteMany({ where: { statementLineId: line.id } })
    const explained = line.matches.filter(m => m.explained)
    if (explained.length) {
      await lockLedger(tx)
      const entries = await tx.journalEntry.findMany({ where: { lines: { some: { id: { in: explained.map(m => m.journalLineId) } } } }, include: { lines: true } })
      for (const e of entries) {
        if (await tx.accountingPeriodClose.findUnique({ where: { month: iso(e.date).slice(0, 7) } })) throw userError(`The books for ${iso(e.date).slice(0, 7)} are closed. Reopen the month to unmatch this line.`, 409)
        const number = await nextEntryNumber(tx)
        await tx.journalEntry.create({ data: { number, date: e.date, memo: `Reverses ${e.number}: ${e.memo}`.slice(0, 300), source: 'bank', documentKey: `${e.documentKey}:reversal`, currency: e.currency, createdById: actor.id, lines: { create: e.lines.map(l => ({ accountId: l.accountId, debit: l.credit, credit: l.debit })) } } })
      }
    }
    await log(tx, actor.id, 'bank.unmatched', 'BankStatementLine', line.id, { journalLineIds: line.matches.map(m => m.journalLineId), explanationsReversed: explained.length })
    return { id: line.id }
  })
}

async function nextEntryNumber(tx: Tx) {
  const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('journalEntry', 1, now()) ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
  return `JE-${String(rows[0].value).padStart(6, '0')}`
}

// A statement line the books don't have yet (bank charges, a card payout, cash paid in, the owner's own money): post
// it to the account chosen, on the line's date, and match it.
export async function explainLine(actor: Actor, input: { statementLineId?: unknown; accountId?: unknown; memo?: unknown }) {
  const accountId = text(input.accountId, 40)
  return db.$transaction(async tx => {
    await lockBank(tx)
    await lockLedger(tx)
    const line = await tx.bankStatementLine.findUnique({ where: { id: text(input.statementLineId, 40) }, include: { matches: true } })
    if (!line) throw userError('Statement line not found.', 404)
    const left = line.amount - line.matches.reduce((n, m) => n + m.amount, 0)
    if (!left) throw userError('This line is already fully matched.', 409)
    const [bank, other] = await Promise.all([
      tx.ledgerAccount.findUnique({ where: { systemKey: ACCOUNT } }),
      tx.ledgerAccount.findUnique({ where: { id: accountId } }),
    ])
    if (!bank) throw userError('The Bank account is missing from the books.', 500)
    if (!other || other.id === bank.id) throw userError('Choose what the money was for.', 400)
    const date = iso(line.date)
    if (await tx.accountingPeriodClose.findUnique({ where: { month: date.slice(0, 7) } })) throw userError(`The books for ${date.slice(0, 7)} are closed. Reopen the month to explain this line.`, 409)
    const memo = (text(input.memo, 160) || line.description).slice(0, 160)
    const n = await tx.journalEntry.count({ where: { documentKey: { startsWith: `bankline:${line.id}:` }, NOT: { documentKey: { endsWith: ':reversal' } } } })
    const a = Math.abs(left)
    const entry = await tx.journalEntry.create({
      data: {
        number: await nextEntryNumber(tx), date: dateOnly(date), memo: `Bank: ${memo}`.slice(0, 200), source: 'bank', documentKey: `bankline:${line.id}:${n + 1}`, currency: line.currency, createdById: actor.id,
        lines: { create: left > 0 ? [{ accountId: bank.id, debit: a, credit: 0 }, { accountId: other.id, debit: 0, credit: a }] : [{ accountId: other.id, debit: a, credit: 0 }, { accountId: bank.id, debit: 0, credit: a }] },
      },
      include: { lines: true },
    })
    const bankLine = entry.lines.find(l => l.accountId === bank.id)!
    await insertMatches(tx, actor, line.id, [bankLine.id], true)
    await log(tx, actor.id, 'bank.explained', 'BankStatementLine', line.id, { entry: entry.number, account: `${other.code} ${other.name}`, amount: left, memo })
    return { entry: entry.number }
  })
}

// ---------------------------------------------------------------- reconciling

async function check(tx: Tx | typeof db, through: string, statementBalance: number) {
  const [row] = await tx.$queryRawUnsafe<{ balance: bigint | null; outstanding: bigint | null; unmatched: bigint }[]>(`
    SELECT
      (SELECT sum(l."debit" - l."credit") FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
        WHERE a."systemKey" = $1 AND e."date" <= $2::date) AS balance,
      (SELECT sum(l."debit" - l."credit") FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
        WHERE a."systemKey" = $1 AND e."date" <= $2::date AND ${NOT_UNDONE}
          AND NOT EXISTS (SELECT 1 FROM "BankMatch" m JOIN "BankStatementLine" s ON s."id" = m."statementLineId" WHERE m."journalLineId" = l."id" AND s."date" <= $2::date)) AS outstanding,
      (SELECT count(*) FROM "BankStatementLine" s WHERE s."accountKey" = $1 AND s."date" <= $2::date
        AND s."amount" <> coalesce((SELECT sum(m."amount") FROM "BankMatch" m WHERE m."statementLineId" = s."id"), 0)) AS unmatched`, ACCOUNT, through)
  const bookBalance = Number(row?.balance ?? 0), outstanding = Number(row?.outstanding ?? 0), unmatchedStatementLines = Number(row?.unmatched ?? 0)
  return { through, statementBalance, bookBalance, outstanding, unmatchedStatementLines, ...reconcileCheck({ statementBalance, bookBalance, outstanding, unmatchedStatementLines }) }
}

function reconcileInput(input: { throughDate?: unknown; statementBalance?: unknown }) {
  if (!validDay(input.throughDate)) throw userError('Choose the statement\'s last day.', 400)
  const through = String(input.throughDate)
  if (through > today()) throw userError('That day has not come yet.', 400)
  const statementBalance = Number(input.statementBalance)
  if (!Number.isInteger(statementBalance) || Math.abs(statementBalance) > MAX_LINE_AMOUNT * 10) throw userError('Enter the closing balance the statement shows.', 400)
  return { through, statementBalance }
}

export async function checkReconciliation(input: { throughDate?: unknown; statementBalance?: unknown }) {
  const { through, statementBalance } = reconcileInput(input)
  return check(db, through, statementBalance)
}

// "The bank and the books agree up to this day": only when every statement line up to it is matched and the closing
// balance is explained to the cent. From then on, lines and matches up to that day cannot change.
export async function reconcile(actor: Actor, input: { throughDate?: unknown; statementBalance?: unknown }) {
  const { through, statementBalance } = reconcileInput(input)
  return db.$transaction(async tx => {
    await lockBank(tx)
    await lockLedger(tx)
    const last = await lastReconciliation(tx)
    if (last && through <= iso(last.throughDate)) throw userError(`The bank is already reconciled up to ${iso(last.throughDate)}.`, 409)
    const c = await check(tx, through, statementBalance)
    if (c.unmatchedStatementLines) throw userError(`${c.unmatchedStatementLines} statement line${c.unmatchedStatementLines === 1 ? ' is' : 's are'} not matched up to ${through}.`, 409, 'UNMATCHED')
    if (c.difference) throw userError(`The statement says ${money(statementBalance)}; the books explain ${money(c.expected)}. ${money(c.difference)} is not accounted for.`, 409, 'DIFFERENCE')
    const row = await tx.bankReconciliation.create({ data: { accountKey: ACCOUNT, throughDate: dateOnly(through), statementBalance, bookBalance: c.bookBalance, outstanding: c.outstanding, createdById: actor.id } })
    await log(tx, actor.id, 'bank.reconciled', 'BankReconciliation', row.id, { through, statementBalance, bookBalance: c.bookBalance, outstanding: c.outstanding })
    return row
  })
}

// Take back the latest reconciliation (the owner, after confirming it is them): its lines and matches can change again.
export async function undoReconciliation(actor: Actor) {
  return db.$transaction(async tx => {
    await lockBank(tx)
    const last = await lastReconciliation(tx)
    if (!last) throw userError('The bank has not been reconciled yet.', 409)
    await tx.bankReconciliation.delete({ where: { id: last.id } })
    await log(tx, actor.id, 'bank.reconciliation_undone', 'BankReconciliation', last.id, { through: iso(last.throughDate), statementBalance: last.statementBalance })
    return { through: iso(last.throughDate) }
  })
}
