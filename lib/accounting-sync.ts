import type { Prisma } from '@prisma/client'
import { db, hasRealDatabase } from '@/lib/prisma'
import { assetPostings } from '@/lib/fixed-assets'
import { getStoreCurrency } from '@/lib/store-currency'
import { accountPaymentPosting, accountPayoutPosting, supplierReturnPosting, staffAdvancePosting, payrollPosting, creditNotePosting, billPosting, invoicePosting, stockAdjustmentDocuments, writeOffPosting, cashMovementPosting, day, delta, entryDate, expensePostings, isBalanced, orderPostings, shiftClosePosting, supplierPaymentPosting, type OrderFacts, type Posting } from '@/lib/accounting'

// The posting run (docs/erp-accounting-2026-12.md): brings the books up to date from the shop's records.
// - Works in batches; each batch is one transaction that first takes the ledger lock, so two runs at once (the daily
//   job and someone pressing "Bring up to date") never post the same difference twice.
// - Orders changed since the last run are looked at (with 10 minutes of overlap); `full` looks at every order and also
//   reverses what was posted for orders that no longer exist. Everything else is small and looked at in full each run.
// - An entry whose own day is in a closed month is dated today instead, and says so.

type Tx = Prisma.TransactionClient
const WATERMARK_KEY = 'accounting.syncedThrough'
const LAST_RUN_KEY = 'accounting.lastRun'
const BATCH = 100
const OVERLAP_MS = 10 * 60_000

export type SyncResult = { entries: number; documents: number; skippedCurrency: number; ranAt: string; full: boolean }

async function nextEntryNumber(tx: Tx) {
  const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('journalEntry', 1, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
  return `JE-${String(rows[0].value).padStart(6, '0')}`
}

// Post one document now, inside the caller's own transaction (docs/erp-stock-control-2026-12.md): for a record that
// is about to disappear with that transaction (a deleted product's stock), so the posting run would never see it.
// Same rules as the run: only the difference from what the document already posted, the ledger lock, a closed month's
// entry dated today. A document with no lines reverses whatever it had posted. Nothing without a real database (the
// in-memory store has no ledger).
export async function postInTransaction(tx: Tx, p: Posting, actorId: string | null) {
  if (!hasRealDatabase()) return null
  const currency = await getStoreCurrency()
  await lockLedger(tx)
  const [ids, closed] = await Promise.all([accountIds(tx), closedMonths(tx)])
  const keyOf = new Map([...ids.entries()].map(([k, v]) => [v, k]))
  const rows = await tx.$queryRaw<{ accountId: string; net: bigint }[]>`
    SELECT l."accountId", sum(l."debit" - l."credit") AS net FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
    WHERE e."documentKey" = ${p.documentKey} GROUP BY 1`
  const lines = delta(p.lines, new Map(rows.map(r => [keyOf.get(r.accountId) || r.accountId, Number(r.net)])))
  if (!lines.length) return null
  if (!isBalanced(lines) || lines.some(l => !ids.has(l.account))) throw new Error(`Posting ${p.documentKey} does not balance or names an unknown account`)
  const { date, late } = entryDate(p.date, closed, day(new Date()))
  return tx.journalEntry.create({ data: {
    number: await nextEntryNumber(tx), date: new Date(`${date}T00:00:00Z`), memo: `${p.memo}${late ? ` (late: from ${p.date}, a closed month)` : ''}`.slice(0, 300), source: p.source, documentKey: p.documentKey, currency, createdById: actorId,
    lines: { create: lines.map(l => ({ accountId: ids.get(l.account)!, debit: l.debit || 0, credit: l.credit || 0 })) },
  } })
}

export async function lockLedger(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ledger'))`
}

export async function closedMonths(client: Tx | typeof db = db) {
  return new Set((await client.accountingPeriodClose.findMany({ select: { month: true } })).map(r => r.month))
}

export async function accountIds(client: Tx | typeof db = db) {
  const rows = await client.ledgerAccount.findMany({ where: { systemKey: { not: null } }, select: { id: true, systemKey: true } })
  return new Map(rows.map(r => [r.systemKey!, r.id]))
}

// Post what is missing for these documents (and, for keys in `gone`, reverse everything they posted).
async function postBatch(postings: Posting[], currency: string, actorId: string | null) {
  if (!postings.length) return 0
  return db.$transaction(async tx => {
    await lockLedger(tx)
    const [ids, closed] = await Promise.all([accountIds(tx), closedMonths(tx)])
    const keyOf = new Map([...ids.entries()].map(([k, v]) => [v, k]))
    const keys = postings.map(p => p.documentKey)
    const rows = await tx.$queryRaw<{ documentKey: string; accountId: string; net: bigint }[]>`
      SELECT e."documentKey", l."accountId", sum(l."debit" - l."credit") AS net
      FROM "JournalLine" l JOIN "JournalEntry" e ON e."id" = l."entryId"
      WHERE e."documentKey" = ANY(${keys}) GROUP BY 1, 2`
    const posted = new Map<string, Map<string, number>>()
    for (const r of rows) {
      const m = posted.get(r.documentKey) || new Map<string, number>()
      m.set(keyOf.get(r.accountId) || r.accountId, Number(r.net))
      posted.set(r.documentKey, m)
    }
    const today = day(new Date())
    let made = 0
    for (const p of postings) {
      const already = posted.get(p.documentKey)
      const lines = delta(p.lines, already || new Map())
      if (!lines.length) continue
      // The database refuses an unbalanced entry when the transaction commits; refusing it here first gives a clear
      // error and never leaves a connection behind a failed commit.
      if (!isBalanced(lines) || lines.some(l => !ids.has(l.account))) throw new Error(`Posting ${p.documentKey} does not balance or names an unknown account`)
      const { date, late } = entryDate(p.date, closed, today)
      const memo = `${p.memo}${already ? ' (change)' : ''}${late ? ` (late: from ${p.date}, a closed month)` : ''}`.slice(0, 300)
      await tx.journalEntry.create({ data: {
        number: await nextEntryNumber(tx), date: new Date(`${date}T00:00:00Z`), memo, source: p.source, documentKey: p.documentKey, currency, createdById: actorId,
        lines: { create: lines.map(l => ({ accountId: ids.get(l.account)!, debit: l.debit || 0, credit: l.credit || 0 })) },
      } })
      made++
    }
    return made
  }, { timeout: 60_000 })
}

const orderSelect = {
  id: true, orderNumber: true, channel: true, status: true, paymentStatus: true, paymentMethod: true, currency: true,
  subtotal: true, discountTotal: true, shippingTotal: true, taxTotal: true, grandTotal: true, createdAt: true, updatedAt: true, tendersJson: true,
  items: { select: { id: true, quantity: true, unitCost: true } },
  events: { where: { status: 'DELIVERED' }, select: { createdAt: true }, orderBy: { createdAt: 'asc' as const }, take: 1 },
  paymentTransactions: { where: { status: 'refunded' }, select: { id: true, amount: true, provider: true, rawJson: true, createdAt: true } },
} as const

async function orderFacts(ids: string[]) {
  const orders = await db.order.findMany({ where: { id: { in: ids } }, select: orderSelect })
  const returns = ids.length ? await db.returnRequest.findMany({ where: { orderId: { in: ids }, restock: true, status: { in: ['RECEIVED', 'REFUNDED'] } }, select: { id: true, orderId: true, receivedAt: true, updatedAt: true, items: { select: { orderItemId: true, quantity: true } } } }) : []
  return orders.map(o => {
    const cost = new Map(o.items.map(i => [i.id, i.unitCost ?? 0]))
    const facts: OrderFacts & { currency: string } = {
      ...o, deliveredAt: o.events[0]?.createdAt ?? null, refunds: o.paymentTransactions,
      restocks: returns.filter(r => r.orderId === o.id).map(r => ({ id: r.id, date: r.receivedAt ?? r.updatedAt, cost: r.items.reduce((n, i) => n + (cost.get(i.orderItemId) || 0) * i.quantity, 0) })),
    }
    return facts
  })
}

export async function syncBooks(opts: { full?: boolean; actorId?: string | null } = {}): Promise<SyncResult> {
  const currency = await getStoreCurrency()
  const started = new Date()
  const today = day(started)
  let entries = 0, documents = 0, skippedCurrency = 0
  const run = async (postings: Posting[]) => {
    for (let i = 0; i < postings.length; i += BATCH) { documents += Math.min(BATCH, postings.length - i); entries += await postBatch(postings.slice(i, i + BATCH), currency, opts.actorId ?? null) }
  }

  // Orders: changed since the last run, or all of them.
  const mark = await db.setting.findUnique({ where: { key: WATERMARK_KEY }, select: { value: true } })
  const since = !opts.full && mark?.value ? new Date(Date.parse(mark.value) - OVERLAP_MS) : null
  const changedReturns = since ? await db.returnRequest.findMany({ where: { updatedAt: { gte: since } }, select: { orderId: true } }) : []
  let cursor: string | undefined
  for (;;) {
    const page = await db.order.findMany({
      where: since ? { OR: [{ updatedAt: { gte: since } }, { id: { in: changedReturns.map(r => r.orderId) } }] } : {},
      select: { id: true }, orderBy: { id: 'asc' }, take: BATCH, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    })
    if (!page.length) break
    cursor = page[page.length - 1].id
    const facts = await orderFacts(page.map(p => p.id))
    const postings: Posting[] = []
    for (const f of facts) {
      if (f.currency !== currency) { skippedCurrency++; continue }
      postings.push(...orderPostings(f))
    }
    await run(postings)
    if (page.length < BATCH) break
  }
  if (opts.full) {
    // Orders that are gone (removed before launch): whatever they posted is reversed.
    const gone = await db.$queryRaw<{ documentKey: string; source: string }[]>`
      SELECT DISTINCT e."documentKey", e."source" FROM "JournalEntry" e
      WHERE e."documentKey" LIKE 'order:%' AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."id" = split_part(e."documentKey", ':', 2))`
    await run(gone.map(g => ({ documentKey: g.documentKey, source: g.source, date: today, memo: 'Order removed', lines: [] })))
  }

  // Everything else, in full.
  const [bills, payments, expenses, moves, shifts, acctPays, invoices, writeOffs, stockMoves, assets, creditNotes, payouts, supplierReturns, advances, payrolls] = await Promise.all([
    db.supplierBill.findMany({ where: { currency }, select: { id: true, number: true, supplierName: true, source: true, total: true, vatAmount: true, issuedOn: true, voidedAt: true } }),
    db.supplierPayment.findMany({ where: { currency }, select: { id: true, number: true, supplierName: true, amount: true, method: true, paidOn: true, voidedAt: true } }),
    db.expense.findMany({ where: { currency }, select: { id: true, name: true, amount: true, monthly: true, startsOn: true, endsOn: true } }),
    db.posCashMovement.findMany({ where: { currency }, select: { id: true, type: true, amount: true, reason: true, createdAt: true } }),
    currency === 'USD' ? db.posShift.findMany({ where: { status: 'CLOSED', closedAt: { not: null } }, select: { id: true, closedAt: true, expectedUsd: true, countedUsd: true } }) : Promise.resolve([]),
    db.customerAccountEntry.findMany({ where: { type: 'PAYMENT', currency }, select: { id: true, amount: true, method: true, createdAt: true } }),
    db.customerInvoice.findMany({ where: { currency }, select: { id: true, number: true, total: true, vatAmount: true, issuedOn: true, voidedAt: true } }),
    db.customerAccountEntry.findMany({ where: { type: 'WRITE_OFF', currency }, select: { id: true, amount: true, createdAt: true } }),
    // Adjustments stamped with their cost (docs/erp-stock-control-2026-12.md); costs are in the store's currency.
    db.inventoryMovement.findMany({ where: { unitCost: { not: null }, type: { in: ['ADJUSTMENT', 'DAMAGE'] } }, select: { id: true, quantity: true, unitCost: true, referenceId: true, reason: true, createdAt: true } }),
    // Fixed assets (docs/erp-budgets-assets-2026-12.md): bought, each ended month's depreciation, sold or scrapped.
    db.fixedAsset.findMany(),
    // Credit notes and money given back (docs/credit-notes-2026-12.md).
    db.creditNote.findMany({ where: { currency }, select: { id: true, number: true, total: true, vatAmount: true, issuedOn: true } }),
    db.customerAccountEntry.findMany({ where: { type: 'PAYOUT', currency }, select: { id: true, amount: true, method: true, createdAt: true } }),
    // Goods sent back to suppliers (docs/supplier-returns-2026-12.md).
    db.supplierReturn.findMany({ where: { currency }, select: { id: true, number: true, supplierName: true, total: true, vatAmount: true, refundAmount: true, refundMethod: true, issuedOn: true, bill: { select: { source: true } } } }),
    // Payroll (docs/payroll-2026-12.md): staff pay is in the store's currency.
    db.staffAdvance.findMany({ select: { id: true, amount: true, method: true, paidOn: true, voidedAt: true } }),
    db.payrollRun.findMany({ where: { status: 'PAID' }, select: { id: true, month: true, method: true, paidOn: true, lines: { select: { base: true, commission: true, bonus: true, deductions: true, advance: true, net: true } } } }),
  ])
  const expenseDocs = expenses.flatMap(e => expensePostings(e, today))
  // A deleted expense, or months no longer due (an end date moved earlier), is reversed.
  const wanted = new Set(expenseDocs.map(p => p.documentKey))
  const postedExpenses = await db.journalEntry.findMany({ where: { documentKey: { startsWith: 'expense:' } }, select: { documentKey: true }, distinct: ['documentKey'] })
  const stale = postedExpenses.filter(p => !wanted.has(p.documentKey)).map(p => ({ documentKey: p.documentKey, source: 'expense', date: today, memo: 'Running cost removed', lines: [] }))
  // An asset whose life was shortened or whose purchase moved later: months it no longer has are reversed.
  const assetDocs = assets.flatMap(a => assetPostings(a))
  const wantedAssets = new Set(assetDocs.map(p => p.documentKey))
  const postedAssets = await db.journalEntry.findMany({ where: { documentKey: { startsWith: 'asset:' } }, select: { documentKey: true }, distinct: ['documentKey'] })
  const staleAssets = postedAssets.filter(p => !wantedAssets.has(p.documentKey)).map(p => ({ documentKey: p.documentKey, source: 'depreciation', date: today, memo: 'Asset schedule changed', lines: [] }))
  await run([
    ...bills.map(billPosting), ...payments.map(supplierPaymentPosting), ...expenseDocs, ...stale,
    ...moves.map(cashMovementPosting), ...shifts.map(s => shiftClosePosting({ ...s, closedAt: s.closedAt! })), ...acctPays.map(accountPaymentPosting),
    ...invoices.map(invoicePosting), ...writeOffs.map(writeOffPosting), ...stockAdjustmentDocuments(stockMoves), ...assetDocs, ...staleAssets, ...creditNotes.map(creditNotePosting), ...payouts.map(accountPayoutPosting),
    ...supplierReturns.map(r => supplierReturnPosting({ ...r, billSource: r.bill.source })),
    ...advances.map(staffAdvancePosting), ...payrolls.map(payrollPosting),
  ])

  const ranAt = started.toISOString()
  await db.$transaction([
    db.setting.upsert({ where: { key: WATERMARK_KEY }, create: { key: WATERMARK_KEY, value: ranAt }, update: { value: ranAt } }),
    db.setting.upsert({ where: { key: LAST_RUN_KEY }, create: { key: LAST_RUN_KEY, value: JSON.stringify({ ranAt, entries, full: !!opts.full }) }, update: { value: JSON.stringify({ ranAt, entries, full: !!opts.full }) } }),
  ])
  return { entries, documents, skippedCurrency, ranAt, full: !!opts.full }
}

export async function lastSync() {
  const row = await db.setting.findUnique({ where: { key: LAST_RUN_KEY }, select: { value: true } })
  try { return row?.value ? JSON.parse(row.value) as { ranAt: string; entries: number; full: boolean } : null } catch { return null }
}
