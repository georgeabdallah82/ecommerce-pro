// Shared by the Orders page (server) and its list (browser): no database here.
// The four numbers above Admin > Orders: what is waiting, and since when.
export type OrderSummary = {
  // When the oldest order waiting to be confirmed came in (null when none waits).
  oldestPendingAt: string | null
  // Orders confirmed or being prepared that came in before today: they are running late.
  prepareFromBeforeToday: number
  // Cash still to come back with orders out for delivery (unpaid cash-on-delivery orders).
  cashOut: number
  // Orders marked delivered today, and on the same weekday last week.
  deliveredToday: number
  deliveredLastWeek: number
}

// "12 min", "3 h", "2 days": how long the oldest order has waited.
export function waitedFor(sinceIso: string | null, now = Date.now()) {
  if (!sinceIso) return ''
  const minutes = Math.max(0, Math.round((now - new Date(sinceIso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.round(hours / 24)} days`
}
