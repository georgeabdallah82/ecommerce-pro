import { db } from '@/lib/prisma'
import { audit } from '@/lib/audit'

// The activity log keeps a year of entries. The daily job (app/api/internal/daily) removes older ones,
// a little at a time, and records how many it removed.
// Money records are kept for 10 years, the usual time a business keeps its books (docs/security-hardening-2026-12.md):
// supplier bills and payments, the books, approvals, staff time and cost changes.
export const AUDIT_RETENTION_DAYS = 365
export const FINANCE_RETENTION_DAYS = 3650
export const FINANCE_ACTION_PREFIXES = ['payables.', 'accounting.', 'approvals.', 'staff_time.', 'inventory.average_cost']
const BATCH = 2000
const MAX_BATCHES = 50

export const isFinanceAction = (action: string) => FINANCE_ACTION_PREFIXES.some(p => action.startsWith(p))

const notFinance = { NOT: FINANCE_ACTION_PREFIXES.map(p => ({ action: { startsWith: p } })) }

export async function pruneAuditLog(now = new Date()) {
  const day = 24 * 60 * 60 * 1000
  const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * day)
  const financeCutoff = new Date(now.getTime() - FINANCE_RETENTION_DAYS * day)
  let removed = 0
  for (const where of [{ createdAt: { lt: cutoff }, AND: [notFinance] }, { createdAt: { lt: financeCutoff } }]) {
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const old = await db.auditLog.findMany({ where, select: { id: true }, orderBy: { createdAt: 'asc' }, take: BATCH })
      if (!old.length) break
      const { count } = await db.auditLog.deleteMany({ where: { id: { in: old.map(row => row.id) } } })
      removed += count
      if (old.length < BATCH) break
    }
  }
  if (removed) await audit(null, 'activity.pruned', 'AuditLog', undefined, { removed, olderThanDays: AUDIT_RETENTION_DAYS, financeOlderThanDays: FINANCE_RETENTION_DAYS })
  return removed
}
