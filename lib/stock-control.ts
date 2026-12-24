// Stock takes, batches and expiry, the arithmetic (docs/erp-stock-control-2026-12.md). Client-safe: no database.

export const DAY = 86_400_000
export const MAX_COUNT = 10_000_000

// ---------------------------------------------------------------- batches

export type BatchRow = { id: string; lot: string; expiresOn: Date | string | null; receivedOn: Date | string; receivedQty: number; closedAt?: Date | string | null }

const t = (d: Date | string | null | undefined) => d == null ? Number.POSITIVE_INFINITY : new Date(d).getTime()

// What is left of each open batch, from the stock on hand: the earliest-expiring stock is taken to be sold first, so
// what remains is in the latest-expiring batches. A batch with no expiry date counts as the latest. Stock beyond all the
// batches' quantities was received without a batch.
export function allocateBatches<B extends BatchRow>(onHand: number, batches: B[]) {
  let left = Math.max(0, onHand)
  const open = batches.filter(b => !b.closedAt)
    .sort((a, b) => t(b.expiresOn) - t(a.expiresOn) || t(b.receivedOn) - t(a.receivedOn) || b.id.localeCompare(a.id))
  const remaining = new Map<string, number>()
  for (const b of open) { const take = Math.min(b.receivedQty, left); remaining.set(b.id, take); left -= take }
  return { remaining, withoutBatch: left }
}

export type ExpiryBucket = 'expired' | 'd30' | 'd60' | 'd90' | 'later' | 'none'
export const utcDay = (d: Date | string | number) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) }
// Days until a batch expires (negative: days since), or null with no date. A batch is still good on its expiry day.
export const daysLeft = (expiresOn: Date | string | null, now = new Date()) => expiresOn == null ? null : Math.round((utcDay(expiresOn) - utcDay(now)) / DAY)
export function expiryBucket(expiresOn: Date | string | null, now = new Date()): ExpiryBucket {
  const d = daysLeft(expiresOn, now)
  if (d === null) return 'none'
  if (d < 0) return 'expired'
  return d <= 30 ? 'd30' : d <= 60 ? 'd60' : d <= 90 ? 'd90' : 'later'
}

// ---------------------------------------------------------------- stock takes

export type TakeLine = { expected: number; counted: number; unitCost: number | null }
// A line's difference is what was found against what the system showed when it was counted.
export const difference = (l: { expected: number; counted: number }) => l.counted - l.expected
export function takeTotals(lines: TakeLine[]) {
  let gain = 0, loss = 0, unitsUp = 0, unitsDown = 0, noCost = 0, changed = 0
  for (const l of lines) {
    const d = difference(l)
    if (!d) continue
    changed++
    if (l.unitCost == null) noCost++
    const v = d * (l.unitCost ?? 0)
    if (d > 0) { unitsUp += d; gain += v } else { unitsDown -= d; loss -= v }
  }
  return { lines: lines.length, changed, unitsUp, unitsDown, gain, loss, net: gain - loss, noCost }
}
