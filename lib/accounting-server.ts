import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { MONTH, accountLedger, day, type AccountType, type Balance } from '@/lib/accounting'
import { lockLedger, syncBooks } from '@/lib/accounting-sync'

// The books, read and written by people (docs/erp-accounting-2026-12.md): reports, manual entries, month close.
// Every write takes the ledger lock and logs itself in the same transaction.

const MAX = 1_000_000_000
const dateOnly = (s: string) => new Date(`${s}T00:00:00Z`)
const validDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

export async function accounts() {
  return db.ledgerAccount.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true, systemKey: true } })
}

// Each account's debits and credits for entries dated from..to (both included; from empty = since the start).
export async function balances(from: string | null, to: string): Promise<Balance[]> {
  const rows = await db.$queryRaw<{ id: string; d: bigint | null; c: bigint | null }[]>`
    SELECT l."accountId" AS id, sum(l."debit") AS d, sum(l."credit") AS c
    FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
    WHERE e."date" <= ${dateOnly(to)} AND (${from}::text IS NULL OR e."date" >= ${from ? dateOnly(from) : dateOnly(to)})
    GROUP BY 1`
  const sums = new Map(rows.map(r => [r.id, { debit: Number(r.d || 0), credit: Number(r.c || 0) }]))
  return (await accounts()).map(a => ({ accountId: a.id, code: a.code, name: a.name, type: a.type as AccountType, ...(sums.get(a.id) || { debit: 0, credit: 0 }) }))
}

export async function ledger(accountId: string, from: string, to: string) {
  const account = await db.ledgerAccount.findUnique({ where: { id: accountId } })
  if (!account) throw userError('Account not found.', 404)
  const [open] = await db.$queryRaw<{ d: bigint | null; c: bigint | null }[]>`
    SELECT sum(l."debit") AS d, sum(l."credit") AS c FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
    WHERE l."accountId" = ${accountId} AND e."date" < ${dateOnly(from)}`
  const d = Number(open?.d || 0), c = Number(open?.c || 0)
  const opening = account.type === 'ASSET' || account.type === 'EXPENSE' ? d - c : c - d
  const lines = await db.journalLine.findMany({
    where: { accountId, entry: { date: { gte: dateOnly(from), lte: dateOnly(to) } } },
    select: { debit: true, credit: true, entry: { select: { id: true, number: true, date: true, memo: true, createdAt: true } } },
    orderBy: [{ entry: { date: 'asc' } }, { entry: { createdAt: 'asc' } }], take: 5000,
  })
  const rows = accountLedger(account.type as AccountType, opening, lines.map(l => ({ date: day(l.entry.date), number: l.entry.number, memo: l.entry.memo, debit: l.debit, credit: l.credit, entryId: l.entry.id })))
  return { account, opening, closing: rows.length ? rows[rows.length - 1].balance : opening, rows, truncated: lines.length === 5000 }
}

export async function journal(opts: { from: string; to: string; source?: string; q?: string; take?: number }) {
  const entries = await db.journalEntry.findMany({
    where: { date: { gte: dateOnly(opts.from), lte: dateOnly(opts.to) }, ...(opts.source ? { source: opts.source } : {}), ...(opts.q ? { OR: [{ memo: { contains: opts.q, mode: 'insensitive' } }, { number: { contains: opts.q, mode: 'insensitive' } }] } : {}) },
    include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: Math.min(opts.take ?? 300, 1000),
  })
  return entries.map(e => ({ id: e.id, number: e.number, date: day(e.date), memo: e.memo, source: e.source, documentKey: e.documentKey, lines: e.lines.map(l => ({ code: l.account.code, name: l.account.name, debit: l.debit, credit: l.credit })) }))
}

// Tax collected per month (sales put it in; refunds and manual corrections take it out).
export async function taxByMonth(from: string, to: string) {
  const rows = await db.$queryRaw<{ month: string; collected: bigint; reversed: bigint }[]>`
    SELECT to_char(e."date", 'YYYY-MM') AS month, sum(l."credit") AS collected, sum(l."debit") AS reversed
    FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE a."systemKey" = 'tax' AND e."date" BETWEEN ${dateOnly(from)} AND ${dateOnly(to)}
    GROUP BY 1 ORDER BY 1`
  return rows.map(r => ({ month: r.month, collected: Number(r.collected), reversed: Number(r.reversed), net: Number(r.collected) - Number(r.reversed) }))
}

// VAT for a filing period (lib/vat-summary.ts): what each source put on Tax collected and VAT to reclaim.
export async function vatRows(from: string, to: string) {
  const rows = await db.$queryRaw<{ account: string; source: string; credit: bigint; debit: bigint }[]>`
    SELECT a."systemKey" AS account, e."source" AS source, sum(l."credit") AS credit, sum(l."debit") AS debit
    FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId" JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE a."systemKey" IN ('tax', 'vat_input') AND e."date" BETWEEN ${dateOnly(from)} AND ${dateOnly(to)}
    GROUP BY 1, 2 ORDER BY 1, 2`
  return rows.map(r => ({ account: r.account as 'tax' | 'vat_input', source: r.source, credit: Number(r.credit), debit: Number(r.debit) }))
}

export async function months() {
  const [rows, closed] = await Promise.all([
    db.$queryRaw<{ month: string; entries: bigint }[]>`SELECT to_char("date", 'YYYY-MM') AS month, count(*) AS entries FROM "JournalEntry" GROUP BY 1 ORDER BY 1 DESC LIMIT 36`,
    db.accountingPeriodClose.findMany({ orderBy: { month: 'desc' } }),
  ])
  const byMonth = new Map(closed.map(c => [c.month, c]))
  const all = new Set([...rows.map(r => r.month), ...closed.map(c => c.month)])
  return [...all].sort().reverse().map(m => ({ month: m, entries: Number(rows.find(r => r.month === m)?.entries || 0), closedAt: byMonth.get(m)?.closedAt ?? null }))
}

export type ManualLine = { accountId?: unknown; debit?: unknown; credit?: unknown }

// A manual entry: opening balances, a correction, something the shop's records don't show (a loan, the owner putting
// money in). Must balance, 2 to 50 lines, not in the future, not in a closed month (the database refuses that too).
export async function createManualEntry(actor: { id: string }, input: { date?: unknown; memo?: unknown; lines?: unknown }) {
  const date = validDay(input.date) ? String(input.date) : ''
  if (!date) throw userError('Choose the date.', 400)
  if (date > day(new Date())) throw userError('The date cannot be in the future.', 400)
  const memo = String(input.memo ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  if (memo.length < 3) throw userError('Say what the entry is for.', 400)
  const raw = Array.isArray(input.lines) ? input.lines as ManualLine[] : []
  if (raw.length < 2 || raw.length > 50) throw userError('An entry needs 2 to 50 lines.', 400)
  const lines = raw.map((l, i) => {
    const debit = Number(l.debit || 0), credit = Number(l.credit || 0)
    if (!Number.isInteger(debit) || !Number.isInteger(credit) || debit < 0 || credit < 0 || debit > MAX || credit > MAX) throw userError(`Line ${i + 1}: amounts must be whole cents from 0.`, 400)
    if ((debit > 0) === (credit > 0)) throw userError(`Line ${i + 1}: put an amount in debit or in credit, not both.`, 400)
    return { accountId: String(l.accountId || ''), debit, credit }
  })
  const d = lines.reduce((n, l) => n + l.debit, 0), c = lines.reduce((n, l) => n + l.credit, 0)
  if (d !== c) throw userError(`Debits (${(d / 100).toFixed(2)}) and credits (${(c / 100).toFixed(2)}) must be equal.`, 400)
  const known = new Set((await db.ledgerAccount.findMany({ where: { id: { in: lines.map(l => l.accountId) } }, select: { id: true } })).map(a => a.id))
  if (lines.some(l => !known.has(l.accountId))) throw userError('Choose an account for every line.', 400)
  const currency = await getStoreCurrency()
  return db.$transaction(async tx => {
    await lockLedger(tx)
    if (await tx.accountingPeriodClose.findUnique({ where: { month: date.slice(0, 7) } })) throw userError(`The books for ${date.slice(0, 7)} are closed.`, 409)
    const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('journalEntry', 1, now()) ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
    const number = `JE-${String(rows[0].value).padStart(6, '0')}`
    const entry = await tx.journalEntry.create({ data: { number, date: dateOnly(date), memo, source: 'manual', documentKey: `manual:${number}`, currency, createdById: actor.id, lines: { create: lines } } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'accounting.manual_entry', entity: 'JournalEntry', entityId: entry.id, metadataJson: JSON.stringify({ number, date, memo, total: d }) } })
    return entry
  })
}

// Undo a manual entry by posting its opposite today. Once only. Entries the shop's records made are corrected by
// changing the record (the next posting run follows it), not here.
export async function reverseManualEntry(actor: { id: string }, entryId: string) {
  return db.$transaction(async tx => {
    await lockLedger(tx)
    const entry = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: true } })
    if (!entry) throw userError('Entry not found.', 404)
    if (entry.source !== 'manual' || entry.documentKey !== `manual:${entry.number}`) throw userError('Only manual entries are reversed here. Entries from orders, bills and payments follow those records.', 400)
    const key = `manual:${entry.number}:reversal`
    if (await tx.journalEntry.findFirst({ where: { documentKey: key }, select: { id: true } })) throw userError('This entry was already reversed.', 409)
    const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('journalEntry', 1, now()) ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
    const number = `JE-${String(rows[0].value).padStart(6, '0')}`
    const reversal = await tx.journalEntry.create({ data: { number, date: dateOnly(day(new Date())), memo: `Reverses ${entry.number}: ${entry.memo}`.slice(0, 300), source: 'manual', documentKey: key, currency: entry.currency, createdById: actor.id,
      lines: { create: entry.lines.map(l => ({ accountId: l.accountId, debit: l.credit, credit: l.debit })) } } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'accounting.entry_reversed', entity: 'JournalEntry', entityId: entry.id, metadataJson: JSON.stringify({ number: entry.number, reversal: number }) } })
    return reversal
  })
}

// Close a month that has ended: first bring the books up to date, so everything dated in it is in. From then on the
// database refuses entries, supplier bills and payments dated in it; later events land on the first open day.
export async function closeMonth(actor: { id: string }, month: unknown) {
  const m = String(month || '')
  if (!MONTH.test(m)) throw userError('Choose a month.', 400)
  if (m >= day(new Date()).slice(0, 7)) throw userError('Only a month that has ended can be closed.', 400)
  await syncBooks({ actorId: actor.id })
  return db.$transaction(async tx => {
    await lockLedger(tx)
    if (await tx.accountingPeriodClose.findUnique({ where: { month: m } })) throw userError(`${m} is already closed.`, 409)
    const row = await tx.accountingPeriodClose.create({ data: { month: m, closedById: actor.id } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'accounting.month_closed', entity: 'AccountingPeriodClose', entityId: m, metadataJson: JSON.stringify({ month: m }) } })
    return row
  })
}

export async function reopenMonth(actor: { id: string }, month: unknown) {
  const m = String(month || '')
  if (!MONTH.test(m)) throw userError('Choose a month.', 400)
  return db.$transaction(async tx => {
    await lockLedger(tx)
    const done = await tx.accountingPeriodClose.deleteMany({ where: { month: m } })
    if (done.count !== 1) throw userError(`${m} is not closed.`, 409)
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'accounting.month_reopened', entity: 'AccountingPeriodClose', entityId: m, metadataJson: JSON.stringify({ month: m }) } })
    return { month: m }
  })
}
