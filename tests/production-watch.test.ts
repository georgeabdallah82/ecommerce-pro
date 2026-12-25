import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { POST } from '@/app/api/internal/production-watch/route'
import {
  CHECKOUT_WINDOW_MS, DAYS_KEPT, HANG_AFTER_MS, HANG_WINDOW_MS, WATCH_ALERT_EVERY_MS, checkoutRefusalSummary, countsAsCheckoutRefusal, countsAsHang,
  dayKeyUtc, hangSummary, noteCheckout, noteHang, parseWatchState, sumDays, tallyDay, visitorTag, weeklyHealth, type WatchState,
} from '@/lib/production-watch'
import { noteServerError, parseServerErrors } from '@/lib/server-errors'

// The production watch (docs/production-watch-2026-12.md): hung requests, refused checkouts, the weekly "Store health".
const read = (path: string) => readFileSync(path, 'utf8')
const T0 = Date.UTC(2026, 11, 21, 10, 0, 0)
const MIN = 60_000

const hangs = (state: WatchState | null, times: number[], path = '/checkout') => {
  let alerts = 0
  for (const t of times) { const next = noteHang(state, t, path); state = next.state; if (next.alert) alerts++ }
  return { state: state!, alerts }
}
const refuse = (visitor: string, reason = 'Please check your checkout details and try again.') => ({ ok: false as const, reason, visitor })
const checkouts = (state: WatchState | null, steps: Array<[number, ReturnType<typeof refuse> | { ok: true }]>) => {
  let alerts = 0
  for (const [t, outcome] of steps) { const next = noteCheckout(state, t, outcome); state = next.state; if (next.alert) alerts++ }
  return { state: state!, alerts }
}

describe('hung requests', () => {
  it('pages and APIs count; the store\'s own jobs and the live chat socket do not', () => {
    assert.equal(HANG_AFTER_MS, 20_000)
    assert.equal(countsAsHang('/checkout', false), true)
    assert.equal(countsAsHang('/api/products', false), true)
    assert.equal(countsAsHang('/api/internal/daily', false), false)
    assert.equal(countsAsHang('/shop', true), false)
    assert.equal(countsAsHang('/api/live-chat/socket', false), false)
  })

  it('3 within 10 minutes make one alert; 2, or 3 spread out, make none', () => {
    assert.equal(hangs(null, [T0, T0 + MIN, T0 + 2 * MIN]).alerts, 1)
    assert.equal(hangs(null, [T0, T0 + MIN]).alerts, 0)
    assert.equal(hangs(null, [T0, T0 + 6 * MIN, T0 + 12 * MIN]).alerts, 0)
  })

  it('after an alert, nothing for 6 hours; a try that failed is tried again in the next window only', () => {
    const told = hangs(null, [T0, T0 + 1000, T0 + 2000])
    const afterTold = { ...told.state, alertedAt: T0 + 2000 }
    assert.equal(hangs(afterTold, [T0 + 3000, T0 + 4000, T0 + 5000]).alerts, 0)
    assert.equal(hangs(afterTold, [T0 + WATCH_ALERT_EVERY_MS + 3000, T0 + WATCH_ALERT_EVERY_MS + 4000, T0 + WATCH_ALERT_EVERY_MS + 5000]).alerts, 1)
    // Not told (the store could not be reached): no new try in the same window, one in the next.
    assert.equal(hangs(told.state, [T0 + 3000, T0 + 4000]).alerts, 0)
    assert.equal(hangs(told.state, [T0 + HANG_WINDOW_MS + 3000, T0 + HANG_WINDOW_MS + 4000, T0 + HANG_WINDOW_MS + 5000]).alerts, 1)
  })

  it('says which pages, in words', () => {
    let state: WatchState | null = null
    for (const [t, p] of [[T0, '/checkout'], [T0 + 1, '/checkout'], [T0 + 2, '/shop']] as Array<[number, string]>) state = noteHang(state, t, p).state
    assert.equal(hangSummary(state!), '3 requests got no answer within 20 seconds in the last 10 minutes: /checkout (2), /shop (1).')
  })
})

describe('refused checkouts', () => {
  it('a refusal is 4xx, but not 429 (the rate limit doing its job), 404 or 405; server errors alert on their own', () => {
    for (const status of [400, 403, 409, 413, 422]) assert.equal(countsAsCheckoutRefusal(status), true, String(status))
    for (const status of [200, 201, 404, 405, 429, 500, 503]) assert.equal(countsAsCheckoutRefusal(status), false, String(status))
  })

  it('5 refusals from 3 visitors in 30 minutes with no order make one alert', () => {
    const steps: Array<[number, ReturnType<typeof refuse>]> = [[T0, refuse('a1')], [T0 + MIN, refuse('b2')], [T0 + 2 * MIN, refuse('c3')], [T0 + 3 * MIN, refuse('a1')], [T0 + 4 * MIN, refuse('b2')]]
    const { state, alerts } = checkouts(null, steps)
    assert.equal(alerts, 1)
    assert.equal(checkoutRefusalSummary(state), '5 tries to place an order were refused in 30 minutes, by 3 different visitors, and no order went through. What they were told: "Please check your checkout details and try again." (5).')
  })

  it('one shopper retrying a wrong phone number, an order that went through, or refusals spread out: no alert', () => {
    const one = Array.from({ length: 8 }, (_, i) => [T0 + i * 1000, refuse('a1')] as [number, ReturnType<typeof refuse>])
    assert.equal(checkouts(null, one).alerts, 0, 'one visitor')
    const withOrder: Array<[number, ReturnType<typeof refuse> | { ok: true }]> = [[T0, refuse('a1')], [T0 + 1000, { ok: true }], [T0 + 2000, refuse('b2')], [T0 + 3000, refuse('c3')], [T0 + 4000, refuse('d4')], [T0 + 5000, refuse('e5')]]
    assert.equal(checkouts(null, withOrder).alerts, 0, 'an order went through in the window')
    const spread = ['a1', 'b2', 'c3', 'd4', 'e5'].map((v, i) => [T0 + i * (CHECKOUT_WINDOW_MS / 2 + MIN), refuse(v)] as [number, ReturnType<typeof refuse>])
    assert.equal(checkouts(null, spread).alerts, 0, 'spread over hours')
  })

  it('the visitor tag is short, the same for one address on one day, and different the next day', async () => {
    const a = await visitorTag('203.0.113.7', T0)
    assert.match(a, /^[0-9a-f]{12}$/)
    assert.equal(await visitorTag('203.0.113.7', T0 + 3600_000), a)
    assert.notEqual(await visitorTag('203.0.113.8', T0), a)
    assert.notEqual(await visitorTag('203.0.113.7', T0 + 86_400_000), a)
  })
})

describe('counts per day, for the weekly report', () => {
  it('each event counts on its UTC day; two weeks are kept', () => {
    let days: Record<string, number> = {}
    for (let d = 0; d < 20; d++) days = tallyDay(days, T0 + d * 86_400_000)
    assert.equal(Object.keys(days).length, DAYS_KEPT)
    assert.equal(days[dayKeyUtc(T0 + 19 * 86_400_000)], 1)
    assert.equal(sumDays({ '2026-12-14': 2, '2026-12-15': 3, '2026-12-21': 4, '2026-12-22': 9 }, '2026-12-15', '2026-12-21'), 7)
  })

  it('hangs, refusals and server errors all keep them; an older server-error file without them still reads the same', () => {
    assert.deepEqual(noteHang(null, T0, '/a').state.days, { '2026-12-21': 1 })
    assert.deepEqual(noteCheckout(null, T0, refuse('a1')).state.days, { '2026-12-21': 1 })
    assert.deepEqual(noteCheckout(null, T0, { ok: true }).state.days, {}, 'an order is not a problem')
    const server = noteServerError(noteServerError(null, T0, '/shop', 500).state, T0 + 1000, '/shop', 500).state
    assert.deepEqual(server.days, { '2026-12-21': 2 })
    assert.deepEqual(parseServerErrors(JSON.stringify(server))?.days, { '2026-12-21': 2 })
    assert.equal('days' in (parseServerErrors(JSON.stringify({ windowStart: T0, count: 1, paths: {}, statuses: {}, alertedAt: null, triedAt: null })) || {}), false)
  })

  it('only a well-formed record is read back', () => {
    assert.equal(parseWatchState('nope'), null)
    assert.equal(parseWatchState('{"count":1}'), null)
    const back = parseWatchState(JSON.stringify({ windowStart: T0, count: 2, keys: { '/a': 2, '/b': 'x' }, visitors: ['abc123', '<script>', 7], successes: -1, alertedAt: 'x', triedAt: T0, days: { '2026-12-21': 2, bad: 1 } }))
    assert.deepEqual(back, { windowStart: T0, count: 2, keys: { '/a': 2 }, visitors: ['abc123'], successes: 0, alertedAt: null, triedAt: T0, days: { '2026-12-21': 2 } })
  })
})

describe('the weekly report\'s "Store health"', () => {
  const quiet = { serverErrors: 0, hungRequests: 0, checkoutRefusals: 3, checkoutBlocked: 0, checkoutFailures: 0, failedCardPayments: 1, jobFailures: [], messagesGaveUp: 0, messagesWaiting: 0 }
  it('all clear when shoppers met no problem; refused tries and declined cards alone are not a problem', () => {
    const h = weeklyHealth(quiet)
    assert.equal(h.allClear, true)
    assert.deepEqual(h.lines.map(l => [l.label, l.value]), [
      ['Pages that answered with a server error', 'None'],
      ['Requests with no answer after 20 seconds', 'None'],
      ['Orders that failed with an error', 'None'],
      ['Times checkout looked blocked for everyone', 'None'],
      ['Tries to order that were refused (mostly details to fix)', '3 tries'],
      ['Card payments that failed', '1 payment'],
      ['Scheduled jobs that failed', 'None'],
      ['Emails and messages that could not be sent', 'None'],
    ])
  })
  it('anything shoppers or the owner would feel needs a look, and is shown in red', () => {
    const h = weeklyHealth({ ...quiet, hungRequests: 4, jobFailures: [{ name: 'The hourly refund check', count: 2 }], messagesGaveUp: 1, messagesWaiting: 2 })
    assert.equal(h.allClear, false)
    assert.deepEqual(h.lines.filter(l => l.bad).map(l => l.value), ['4 requests', 'The hourly refund check (2)', '1 gave up, 2 still being retried'])
    assert.equal(weeklyHealth({ ...quiet, checkoutBlocked: 1 }).allClear, false)
  })
})

describe('the Worker counts, the store tells the owner, the report reads it', () => {
  it('the Worker times every request and records each checkout\'s outcome before the answer streams', () => {
    const worker = read('worker.ts')
    assert.match(worker, /if \(countsAsHang\(url\.pathname, request\.headers\.has\('x-internal-job'\)\)\) \{\n\s+ctx\.waitUntil\(new Promise<boolean>\(resolve => \{\n\s+const timer = setTimeout\(\(\) => resolve\(true\), HANG_AFTER_MS\)/)
    assert.match(worker, /\} catch \(error\) \{\n\s+answered\(\)\n\s+noteStatus\(500\)/)
    assert.match(worker, /answered\(\)\n\s+noteStatus\(response\.status\)\n\s+noteCheckoutAnswer\(request, response, url, env, ctx\)\n(?:(?!response\.body\.pipeTo)[\s\S]){0,1200}?\n\s+if \(response\.body\)/)
    assert.match(worker, /const copy = response\.clone\(\)/)
    // A burst must not lose counts: updates to one file run one after another (a lost update was found in testing).
    assert.match(worker, /const \{ state, alert \} = await oneAtATime\(key, async \(\) => \{/)
    assert.match(worker, /countAndMaybeAlert\(key, \(text, now\) => note\(text \? parseWatchState\(text\) : null, now\), '\/api\/internal\/production-watch'/)
  })

  it('the alert route takes only the Worker\'s key or the bearer, and only a report past the rules', async () => {
    process.env.CRON_SECRET = 'test-cron-secret'
    const send = (body: unknown, auth?: string) => POST(new Request('http://x/api/internal/production-watch', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) }))
    const ok = 'Bearer test-cron-secret'
    assert.equal((await send({ kind: 'hangs', state: { windowStart: T0, count: 5 } })).status, 401)
    assert.equal((await send({ kind: 'hangs', state: { windowStart: T0, count: 5 } }, 'Bearer wrong')).status, 401)
    assert.equal((await send({ kind: 'hangs', state: { windowStart: T0, count: 2 } }, ok)).status, 400)
    assert.equal((await send({ kind: 'checkout', state: { windowStart: T0, count: 6, successes: 1 } }, ok)).status, 400)
    assert.equal((await send({ kind: 'other', state: { windowStart: T0, count: 9 } }, ok)).status, 400)
  })

  it('every report is logged, and the owner is told at most once in 6 hours, while order alerts are on', () => {
    const alerts = read('lib/order-alerts.ts')
    assert.match(alerts, /await audit\(null, 'store\.hung_requests', 'Store', 'hung-requests', \{ count, summary \}\)/)
    assert.match(alerts, /await audit\(null, 'store\.checkout_refusals', 'Store', 'checkout-refusals', \{ count, summary \}\)/)
    assert.match(alerts, /await audit\(null, 'checkout\.failed', 'Checkout', 'checkout', \{ kind \}\)/)
    assert.match(alerts, /if \(!\(await orderProblemAlertsOn\(\)\)\) return false\n\s+const gate = await consumeDurableRateLimit\('alert:hung-requests', 1, WATCH_ALERT_WINDOW_MS\)/)
    assert.match(alerts, /if \(!\(await orderProblemAlertsOn\(\)\)\) return false\n\s+const gate = await consumeDurableRateLimit\('alert:checkout-refusals', 1, WATCH_ALERT_WINDOW_MS\)/)
  })

  it('the weekly report adds "Store health", and a part that fails leaves the report going out', () => {
    const job = read('lib/weekly-report-job.ts')
    assert.match(job, /weekHealth\(now, timezone, week\)\.catch\(error => \{ console\.error\('\[weekly\] store health failed', error\); return null \}\)/)
    assert.match(job, /bucketDays\(SERVER_ERRORS_KEY, parseServerErrors\),\n\s+bucketDays\(HANGS_KEY, parseWatchState\),\n\s+bucketDays\(CHECKOUT_REFUSALS_KEY, parseWatchState\)/)
    const email = read('lib/email.ts')
    assert.match(email, /Store health<\/p>/)
    assert.match(email, /\.\.\.\(r\.health \? \[`Store health: \$\{r\.health\.allClear \? 'all clear' : 'something needs a look'\}\.`/)
  })
})
