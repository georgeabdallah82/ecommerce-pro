// What the database did for one request (lib/prisma.ts adds to it; worker.ts reads it when the request ends):
// how many queries, how long they took in total, and how many stalled (retried or ran out of time).
// Kept per request context on globalThis so every bundle's copy of this module shares it, like the connections.
// ms: time during which at least one query was running (queries often run side by side, so their own times would
// add up to more than the request took). inFlight/since track that.
export type DbRequestStats = { queries: number; ms: number; retries: number; timeouts: number; inFlight?: number; since?: number }

const STATS = Symbol.for('yallahaul.dbRequestStats')
const byRequest: WeakMap<object, DbRequestStats> = ((globalThis as any)[STATS] ??= new WeakMap())

export function dbStatsFor(ctx: object): DbRequestStats {
  let stats = byRequest.get(ctx)
  if (!stats) byRequest.set(ctx, (stats = { queries: 0, ms: 0, retries: 0, timeouts: 0, inFlight: 0 }))
  return stats
}

export function peekDbStats(ctx: object): DbRequestStats | undefined {
  return byRequest.get(ctx)
}

// "db;dur=42.1;desc="3 queries"": shows in the browser's network panel (Timing), so slow pages can be told apart
// from a slow database without access to the server logs.
export function serverTiming(stats: DbRequestStats | undefined, totalMs: number) {
  const parts = [`app;dur=${totalMs.toFixed(1)}`]
  if (stats && stats.queries) parts.unshift(`db;dur=${stats.ms.toFixed(1)};desc="${stats.queries} ${stats.queries === 1 ? 'query' : 'queries'}"`)
  return parts.join(', ')
}

// A query starts / ends: the database counts as busy from the first query starting until the last one ending.
export function queryStarted(stats: DbRequestStats, now = Date.now()) {
  if (!stats.inFlight) stats.since = now
  stats.inFlight = (stats.inFlight || 0) + 1
}
export function queryEnded(stats: DbRequestStats, now = Date.now()) {
  stats.inFlight = Math.max(0, (stats.inFlight || 0) - 1)
  if (!stats.inFlight && stats.since != null) { stats.ms += Math.max(0, now - stats.since); stats.since = undefined }
}
