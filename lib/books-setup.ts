import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { postInTransaction } from '@/lib/accounting-sync'
import { day, type Posting } from '@/lib/accounting'
import { loadStockValue } from '@/lib/stock-value-server'

// Set up the books (docs/books-setup-2026-12.md): what the shop already had the day it started keeping these books.
// The books start empty, but the bank had money, the drawers had cash and the shelves had stock. Without these, the
// first bank reconciliation can't meet the statement and the balance sheet is short. One opening entry holds them, all
// against the owner's equity, dated the start day; saving again posts only the difference (or moves it to a new day).

export const OPENING_KEY = 'accounting.opening'
export type Opening = { date: string; bank: number; cash: number; stock: number; savedAt: string }
const MAX = 1_000_000_000
const validDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

export function readOpening(value: string | null | undefined): Opening | null {
  try { const o = JSON.parse(value || 'null'); return o && validDay(o.date) ? { date: o.date, bank: Number(o.bank) || 0, cash: Number(o.cash) || 0, stock: Number(o.stock) || 0, savedAt: String(o.savedAt || '') } : null } catch { return null }
}

// The opening entry: each account its amount, the owner's equity the rest (a bank overdraft is money owed: a credit).
export function openingPosting(o: { date: string; bank: number; cash: number; stock: number }): Posting {
  const lines: Posting['lines'] = []
  if (o.bank > 0) lines.push({ account: 'bank', debit: o.bank }); else if (o.bank < 0) lines.push({ account: 'bank', credit: -o.bank })
  if (o.cash > 0) lines.push({ account: 'cash', debit: o.cash })
  if (o.stock > 0) lines.push({ account: 'stock', debit: o.stock })
  const total = o.bank + o.cash + o.stock
  if (total > 0) lines.push({ account: 'equity', credit: total }); else if (total < 0) lines.push({ account: 'equity', debit: -total })
  return { documentKey: `opening:${o.date}`, source: 'opening', date: o.date, memo: 'Opening balances: what the shop had when the books started', lines }
}

async function balanceOf(key: string) {
  const rows = await db.$queryRaw<{ net: bigint | null }[]>`SELECT sum(l."debit" - l."credit") AS net FROM "JournalLine" l JOIN "LedgerAccount" a ON a."id" = l."accountId" WHERE a."systemKey" = ${key}`
  return Number(rows[0]?.net ?? 0)
}

export async function loadSetup() {
  const [row, currency, first, stockBooks, bankBooks, stockValue, assets, reconciled, statementLines] = await Promise.all([
    db.setting.findUnique({ where: { key: OPENING_KEY }, select: { value: true } }),
    getStoreCurrency(),
    db.journalEntry.findFirst({ where: { NOT: { source: 'opening' } }, orderBy: { date: 'asc' }, select: { date: true } }),
    balanceOf('stock'), balanceOf('bank'),
    loadStockValue().then(v => v.totals.value).catch(() => null),
    db.fixedAsset.count({ where: { voidedAt: null } }),
    db.bankReconciliation.findFirst({ orderBy: { throughDate: 'desc' }, select: { throughDate: true } }),
    db.bankStatementLine.count(),
  ])
  const opening = readOpening(row?.value)
  return {
    currency, opening,
    firstEntry: first ? day(first.date) : null,
    // The opening stock that makes the books' Stock match the shelf today (stock value at average cost).
    stockSuggestion: stockValue === null ? null : Math.max(0, stockValue - stockBooks + (opening?.stock ?? 0)),
    stockValue, stockBooks, bankBooks,
    assets, reconciledThrough: reconciled ? day(reconciled.throughDate) : null, statementLines,
  }
}

export async function saveOpening(actor: { id: string }, input: { date?: unknown; bank?: unknown; cash?: unknown; stock?: unknown }) {
  if (!validDay(input.date)) throw userError('Choose the day you started keeping these books.', 400)
  const date = String(input.date)
  if (date > day(new Date())) throw userError('The start day cannot be in the future.', 400)
  if (date < '2000-01-01') throw userError('The start day is too far back.', 400)
  const amount = (v: unknown, label: string, min: number) => { const n = Number(v ?? 0); if (!Number.isInteger(n) || n < min || n > MAX) throw userError(`Enter ${label}.`, 400); return n }
  const o = { date, bank: amount(input.bank, 'the bank balance (below 0 if overdrawn)', -MAX), cash: amount(input.cash, 'the cash on hand (0 or more)', 0), stock: amount(input.stock, 'the stock value (0 or more)', 0) }
  return db.$transaction(async tx => {
    const before = readOpening((await tx.setting.findUnique({ where: { key: OPENING_KEY }, select: { value: true } }))?.value)
    // A new start day: the old day's entry is reversed and the whole opening posted on the new one.
    if (before && before.date !== date) await postInTransaction(tx, { ...openingPosting(before), lines: [], memo: 'Opening balances moved to another day' }, actor.id)
    const entry = await postInTransaction(tx, openingPosting(o), actor.id)
    const saved: Opening = { ...o, savedAt: new Date().toISOString() }
    await tx.setting.upsert({ where: { key: OPENING_KEY }, create: { key: OPENING_KEY, value: JSON.stringify(saved) }, update: { value: JSON.stringify(saved) } })
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'accounting.opening_saved', entity: 'Setting', entityId: OPENING_KEY, metadataJson: JSON.stringify({ before, after: o, entry: entry?.number ?? null }) } })
    return { opening: saved, entry: entry?.number ?? null }
  })
}
