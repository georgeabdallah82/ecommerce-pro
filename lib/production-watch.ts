// The production watch (docs/production-watch-2026-12.md): what the Worker (worker.ts) counts besides server errors
// (lib/server-errors.ts), in small files in the media bucket, so the counts survive a database that is itself failing.
//
// - Hung requests: a page or API that has not started to answer 20 seconds after the request came in. Three within
//   ten minutes tell the owner ("The store is slow to answer").
// - Refused checkouts: placing an order answered with a refusal (400, 403, 409, 413) instead of an order. A shopper
//   who typed a wrong phone number is refused too, so the owner is told only when at least 5 refusals, from at least
//   3 different visitors, came in 30 minutes in which no order went through: then checkout itself is likely broken.
//   Server errors in checkout already tell the owner at once (lib/order-alerts.ts alertCheckoutFailure).
//
// Like server errors: at most one alert every 6 hours per kind, and only a try that reached the store counts as told.
// Every file also keeps a count per day (UTC) for two weeks, which the weekly report reads (lib/weekly-report-job.ts).
// Pure functions only: the Worker and the store both use them, and the tests run them directly.

export const HANGS_KEY = 'ops/hung-requests.json'
export const CHECKOUT_REFUSALS_KEY = 'ops/checkout-refusals.json'
// Database stalls (lib/prisma.ts "Time limits"): reads that got no answer in time and were retried, and calls that
// ran out of time altogether. Counted per day and by page for Website status and the weekly report; no alert of
// their own (a stall long enough to matter already shows as a hung request or a server error).
export const DB_RETRIES_KEY = 'ops/db-retries.json'
export const DB_TIMEOUTS_KEY = 'ops/db-timeouts.json'

export const HANG_AFTER_MS = 20_000
export const HANG_WINDOW_MS = 10 * 60_000
export const HANG_THRESHOLD = 3

export const CHECKOUT_WINDOW_MS = 30 * 60_000
export const CHECKOUT_REFUSAL_THRESHOLD = 5
export const CHECKOUT_MIN_VISITORS = 3

export const WATCH_ALERT_EVERY_MS = 6 * 60 * 60_000
export const DAYS_KEPT = 15
const MAX_KEYS = 10
const MAX_VISITORS = 20

export type WatchKind = 'hangs' | 'checkout' | 'db'

export type WatchState = {
  windowStart: number
  // Events in the window: hung requests, or refused checkouts.
  count: number
  // By page (hangs) or by the refusal's message (checkouts).
  keys: Record<string, number>
  // Checkouts only: short hashes of the refused visitors in the window, and the orders that went through in it.
  visitors: string[]
  successes: number
  alertedAt: number | null
  triedAt: number | null
  // Events per UTC day ("2026-12-21"), the last DAYS_KEPT days.
  days: Record<string, number>
}

export const dayKeyUtc = (now: number) => new Date(now).toISOString().slice(0, 10)

const counts = (value: unknown, limit = 50): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, n]) => typeof n === 'number' && Number.isFinite(n) && n > 0).slice(0, limit)) as Record<string, number>
}
const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function parseWatchState(text: string | null | undefined): WatchState | null {
  try {
    const raw = JSON.parse(String(text ?? ''))
    if (!raw || typeof raw !== 'object' || typeof raw.windowStart !== 'number' || typeof raw.count !== 'number') return null
    return {
      windowStart: raw.windowStart,
      count: Math.max(0, Math.floor(raw.count)),
      keys: counts(raw.keys),
      visitors: Array.isArray(raw.visitors) ? raw.visitors.filter((v: unknown) => typeof v === 'string' && /^[0-9a-f]{1,16}$/.test(v)).slice(0, MAX_VISITORS) : [],
      successes: typeof raw.successes === 'number' && raw.successes > 0 ? Math.floor(raw.successes) : 0,
      alertedAt: time(raw.alertedAt),
      triedAt: time(raw.triedAt),
      days: Object.fromEntries(Object.entries(counts(raw.days, DAYS_KEPT + 5)).filter(([day]) => /^\d{4}-\d{2}-\d{2}$/.test(day))),
    }
  } catch {
    return null
  }
}

// One more event today; days older than DAYS_KEPT are dropped.
export function tallyDay(days: Record<string, number> | undefined, now: number): Record<string, number> {
  const today = dayKeyUtc(now)
  const oldest = dayKeyUtc(now - (DAYS_KEPT - 1) * 86_400_000)
  const kept = Object.entries(days || {}).filter(([day]) => day >= oldest && day <= today)
  const map = Object.fromEntries(kept)
  map[today] = (map[today] || 0) + 1
  return map
}

// Events between two UTC days, both included.
export function sumDays(days: Record<string, number> | undefined, from: string, to: string) {
  return Object.entries(days || {}).reduce((sum, [day, n]) => (day >= from && day <= to ? sum + n : sum), 0)
}

// The key that just happened always stays, with the others seen most.
function bump(keys: Record<string, number>, key: string) {
  const merged: Record<string, number> = { ...keys, [key]: (keys[key] || 0) + 1 }
  const others = Object.entries(merged).filter(([k]) => k !== key).sort((a, b) => b[1] - a[1]).slice(0, MAX_KEYS - 1)
  return Object.fromEntries([...others, [key, merged[key]] as [string, number]].sort((a, b) => b[1] - a[1]))
}

function windowFor(state: WatchState | null, now: number, windowMs: number): WatchState {
  const fresh = !state || now - state.windowStart >= windowMs || now < state.windowStart
  if (!fresh) return state
  return { windowStart: now, count: 0, keys: {}, visitors: [], successes: 0, alertedAt: state?.alertedAt ?? null, triedAt: state?.triedAt ?? null, days: state?.days ?? {} }
}

const quiet = (state: WatchState, now: number, windowMs: number) =>
  (!state.alertedAt || now - state.alertedAt >= WATCH_ALERT_EVERY_MS) && (!state.triedAt || now - state.triedAt >= windowMs)

// ---------------------------------------------------------------- hung requests

// Pages and APIs shoppers and staff wait for. Not the store's own scheduled jobs (they may run long, and report
// their failures themselves), and not the live chat socket, which stays open on purpose (worker.ts hands it over).
export function countsAsHang(pathname: string, internalJob: boolean) {
  return !internalJob && !pathname.startsWith('/api/internal/') && pathname !== '/api/live-chat/socket'
}

export function noteHang(state: WatchState | null, now: number, path: string): { state: WatchState; alert: boolean } {
  const base = windowFor(state, now, HANG_WINDOW_MS)
  const next: WatchState = { ...base, count: base.count + 1, keys: bump(base.keys, (path || '/').slice(0, 120)), days: tallyDay(base.days, now) }
  const alert = next.count >= HANG_THRESHOLD && quiet(base, now, HANG_WINDOW_MS)
  return { state: alert ? { ...next, triedAt: now } : next, alert }
}

// ---------------------------------------------------------------- database stalls

// `times` events on one page (a request can stall more than once); never an alert.
export function noteDbStall(state: WatchState | null, now: number, path: string, times = 1): { state: WatchState; alert: boolean } {
  let next = windowFor(state, now, HANG_WINDOW_MS)
  for (let i = 0; i < Math.max(1, Math.floor(times)); i++) next = { ...next, count: next.count + 1, keys: bump(next.keys, (path || '/').slice(0, 120)), days: tallyDay(next.days, now) }
  return { state: next, alert: false }
}

// For Website status: events in the last `days` UTC days (today included), and the pages seen most in the window.
export function recentDays(state: WatchState | null, now: number, days = 7) {
  if (!state) return 0
  return sumDays(state.days, dayKeyUtc(now - (days - 1) * 86_400_000), dayKeyUtc(now))
}

// "3 requests got no answer within 20 seconds in the last 10 minutes: /checkout (2), /shop (1)."
export function hangSummary(state: Pick<WatchState, 'count' | 'keys'>) {
  const pages = Object.entries(state.keys).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => `${p} (${n})`).join(', ')
  return `${state.count} request${state.count === 1 ? '' : 's'} got no answer within ${HANG_AFTER_MS / 1000} seconds in the last ${HANG_WINDOW_MS / 60_000} minutes${pages ? `: ${pages}` : ''}.`
}

// ---------------------------------------------------------------- refused checkouts

// A refusal from placing an order (app/api/checkout). Not 429 (too many tries: the rate limit doing its job), and
// not 5xx (a server error, which alerts at once on its own).
export function countsAsCheckoutRefusal(status: number) {
  return status >= 400 && status < 500 && status !== 429 && status !== 404 && status !== 405
}

export type CheckoutOutcome = { ok: true } | { ok: false; reason: string; visitor: string }

export function noteCheckout(state: WatchState | null, now: number, outcome: CheckoutOutcome): { state: WatchState; alert: boolean } {
  const base = windowFor(state, now, CHECKOUT_WINDOW_MS)
  if (outcome.ok) return { state: { ...base, successes: base.successes + 1 }, alert: false }
  const reason = (outcome.reason || 'Refused').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Refused'
  const visitors = outcome.visitor && !base.visitors.includes(outcome.visitor) ? [...base.visitors, outcome.visitor].slice(-MAX_VISITORS) : base.visitors
  const next: WatchState = { ...base, count: base.count + 1, keys: bump(base.keys, reason), visitors, days: tallyDay(base.days, now) }
  const alert = next.count >= CHECKOUT_REFUSAL_THRESHOLD && next.successes === 0 && next.visitors.length >= CHECKOUT_MIN_VISITORS && quiet(base, now, CHECKOUT_WINDOW_MS)
  return { state: alert ? { ...next, triedAt: now } : next, alert }
}

// "6 tries to place an order were refused in 30 minutes, by 4 different visitors, and no order went through.
// What they were told: "Please check your checkout details and try again." (5), ..."
export function checkoutRefusalSummary(state: Pick<WatchState, 'count' | 'keys' | 'visitors'>) {
  const reasons = Object.entries(state.keys).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `"${r}" (${n})`).join(', ')
  const visitors = state.visitors.length
  return `${state.count} tr${state.count === 1 ? 'y' : 'ies'} to place an order ${state.count === 1 ? 'was' : 'were'} refused in ${CHECKOUT_WINDOW_MS / 60_000} minutes${visitors ? `, by ${visitors} different visitor${visitors === 1 ? '' : 's'}` : ''}, and no order went through.${reasons ? ` What they were told: ${reasons}.` : ''}`
}

// A short, daily-changing tag for a visitor (their address and the day, hashed), so the same shopper retrying
// counts once. Kept only in the 30-minute window.
export async function visitorTag(ip: string, now: number) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${dayKeyUtc(now)}|${ip || 'unknown'}`))
  return [...new Uint8Array(bytes).slice(0, 6)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------- the weekly report's section

export type WeeklyHealthInput = {
  serverErrors: number
  hungRequests: number
  checkoutRefusals: number
  // Times the refusal rule fired (checkout looked blocked for everyone), from the activity log.
  checkoutBlocked: number
  checkoutFailures: number
  failedCardPayments: number
  jobFailures: Array<{ name: string; count: number }>
  messagesGaveUp: number
  messagesWaiting: number
}

export type WeeklyHealth = { allClear: boolean; lines: Array<{ label: string; value: string; bad: boolean }> }

// The "Store health" lines of the weekly report: each is "None" or a count. Refused tries to order are mostly a
// shopper's own mistake (a wrong phone number), so they are a problem only when checkout looked blocked for everyone.
export function weeklyHealth(input: WeeklyHealthInput): WeeklyHealth {
  const n = (count: number, one: string, many: string) => (count ? `${count} ${count === 1 ? one : many}` : 'None')
  const jobs = input.jobFailures.filter(j => j.count > 0)
  const lines = [
    { label: 'Pages that answered with a server error', value: n(input.serverErrors, 'request', 'requests'), bad: input.serverErrors > 0 },
    { label: 'Requests with no answer after 20 seconds', value: n(input.hungRequests, 'request', 'requests'), bad: input.hungRequests > 0 },
    { label: 'Orders that failed with an error', value: n(input.checkoutFailures, 'time', 'times'), bad: input.checkoutFailures > 0 },
    { label: 'Times checkout looked blocked for everyone', value: n(input.checkoutBlocked, 'time', 'times'), bad: input.checkoutBlocked > 0 },
    { label: 'Tries to order that were refused (mostly details to fix)', value: n(input.checkoutRefusals, 'try', 'tries'), bad: false },
    { label: 'Card payments that failed', value: n(input.failedCardPayments, 'payment', 'payments'), bad: false },
    { label: 'Scheduled jobs that failed', value: jobs.length ? jobs.map(j => `${j.name} (${j.count})`).join(', ') : 'None', bad: jobs.length > 0 },
    { label: 'Emails and messages that could not be sent', value: input.messagesGaveUp ? `${input.messagesGaveUp} gave up${input.messagesWaiting ? `, ${input.messagesWaiting} still being retried` : ''}` : input.messagesWaiting ? `${input.messagesWaiting} still being retried` : 'None', bad: input.messagesGaveUp > 0 },
  ]
  return { allClear: !lines.some(line => line.bad), lines }
}
