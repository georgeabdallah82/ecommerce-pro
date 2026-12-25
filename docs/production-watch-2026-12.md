# Production watch (R3, December 2026)

Alerts for a store that hangs or whose checkout is blocked, and a "Store health" section in the Monday weekly report.

## What was already watched

- A checkout that fails with a server error tells the owner at once (`lib/order-alerts.ts` `alertCheckoutFailure`).
- 5 server errors within 10 minutes tell the owner (docs/server-error-alerts-2026-11.md).
- A failed scheduled job tells the owner (docs/backend-alerts-2026-11.md).
- Requests Cloudflare stopped are checked every 6 hours (`.github/workflows/store-errors.yml`).

## The gaps, and what changed

1. **A request that hangs told nobody.** A stuck database or outside service leaves shoppers waiting, then they give
   up; no error is ever answered, so nothing above counted it.
   - The Worker (`worker.ts`) starts a timer with each request. One that has not started to answer after **20
     seconds** is counted as hung, in `ops/hung-requests.json` in the media bucket. The timer runs in `waitUntil`, so
     a request is counted even when the shopper gave up and the request was cancelled.
   - **3 within 10 minutes** tell the owner: "The store is slow to answer", with the pages (e.g. "3 requests got no
     answer within 20 seconds in the last 10 minutes: /checkout (2), /shop (1).").
   - Not counted: the store's own scheduled jobs (they may run long, and report their failures themselves), and the
     live chat socket, which stays open on purpose.
2. **A checkout that refuses everyone told nobody.** A bug or a wrong setting that makes checkout answer "Please check
   your details" (400) or similar to every shopper is not a server error, so no alert went out while orders stopped.
   - The Worker records what each order attempt (`POST /api/checkout`) answered: an order, or a refusal (400, 403,
     409, 413) with the message the shopper read. Not 429 (the rate limit doing its job) and not 5xx (which alert on
     their own). Kept in `ops/checkout-refusals.json`.
   - Shoppers make mistakes, so the rule is strict: **at least 5 refusals in 30 minutes, from at least 3 different
     visitors, while no order went through** in that time. Then: "Customers may not be able to order", quoting what
     they were told.
   - A visitor is a short hash of their address and the day, kept only in the 30-minute window; addresses are never
     stored.
3. **The weekly report had no health section.** It now ends with "Store health" for the week:
   - pages that answered with a server error;
   - requests with no answer after 20 seconds;
   - orders that failed with an error;
   - times checkout looked blocked for everyone;
   - tries to order that were refused (mostly details to fix);
   - card payments that failed;
   - scheduled jobs that failed, by name;
   - emails and messages that gave up, and how many are still being retried.

   The heading says "All clear" or "Something needs a look", and lines that need a look are in red. Refused tries and
   failed card payments alone are not a problem (shoppers' mistakes, declined cards). The counts from the Worker are
   kept per UTC day for two weeks, so the week's edges can be a few hours off from the store's own days; the rest
   comes from the activity log, the orders and the message retries. A part that fails to load leaves its count at 0;
   the report still goes out.

All alerts follow the existing rules: every report goes in the activity log (`store.hung_requests`,
`store.checkout_refusals`, and now `checkout.failed` for checkout's server errors, which the weekly report counts); the
owner is told by push and email, at most once every 6 hours per kind, only while "Tell me about order problems" is on
(Settings > Notifications), and only a try that reached the store counts as told.

## A lost count, found and fixed

The first runtime test froze the database under three requests at once: only 2 of the 3 hangs were counted. All three
timers fired in the same millisecond and each read the counter file before the others wrote it back. Hangs and errors
come in exactly such bursts. Updates to each counter file now run one after another in a Worker instance
(`oneAtATime` in `worker.ts`), and the alert is sent after that queue is free, so a stuck alert never holds up the next
count. This also fixes the same weakness in the server-error counter. Updates from two Worker instances at the same
instant can still race; that only delays an alert, never makes a false one.

## Verification

- `npm run typecheck`, `npm run lint` (no new warnings), `npm test` (1921 pass; `tests/production-watch.test.ts` adds
  17), `npm run test:db` (124 pass), `npm run backend:audit` and `npm run build:cloudflare` pass.
- **In the Cloudflare runtime** (`wrangler dev`), with a small relay in front of the local PostgreSQL that can freeze
  new connections:
  - 3 requests to `/api/cart/validate` with the database frozen (two clients gave up after 8 s, one waited 25 s): all
    3 counted as hung at 20 s, one alert reached the store, the activity log has "3 requests got no answer within 20
    seconds in the last 10 minutes: /api/cart/validate (3).", and the file records the owner as told;
  - 3 more hangs straight after: counted (6), no second alert (6-hour limit); the store answered normally (44 ms) once
    the database was back;
  - 6 refused order attempts from one visitor: no alert; 2 more from two other visitors: one alert, "8 tries to place
    an order were refused in 30 minutes, by 3 different visitors, and no order went through. What they were told:
    "Please check your checkout details and try again." (8)." The file holds 3 short visitor hashes, no addresses;
  - a real cash-on-delivery order through the browser still went through, and was counted as a success.
- **The weekly report**, run for Monday 21 December against the local database with 4 test activity-log entries
  (deleted afterwards) and email captured by a local test server: the email has the section with "The hourly refund
  check (2)", "1 time", "1 gave up" in red under "Something needs a look". It was run outside the Worker, so the three
  bucket counts read "None" there; those are covered by the runtime test above and the unit tests.
- The browser tests from the audit (cart, stock, coupons, checkout) still pass with the per-request timer.
- The local store was left as it was: test entries, the weekly report's sent marker and the test order were removed
  or cancelled, and the stock put back.

## Database time limits (25 December 2026)

After a hang alert on two admin background requests (`/api/admin/notices`, `/api/admin/notifications/push`), each only
two small reads, single database queries got a time limit (`lib/prisma.ts`, "Time limits"):

- A plain read (`SELECT` that locks nothing) gets 8 seconds, then one more try on a new connection, so a short stall
  heals itself inside the 20-second hang mark.
- Anything that may write (including Prisma's `INSERT ... RETURNING`) gets 15 seconds and is never repeated, since the
  first attempt may already have landed; it fails with "The database did not answer within 15 seconds".
- Transactions keep Prisma's own limits.

## Database stalls on Website status, and speed (25 December 2026)

- Every request keeps its own database stats (`lib/db-request-stats.ts`): queries, time, retries, time-outs. When it
  ends, the Worker adds any retries to `ops/db-retries.json` and time-outs to `ops/db-timeouts.json` (per day and by
  page; no alert of their own). Website status > Database shows the last 7 days next to requests with no answer.
- A time-out is answered "The database is slow to answer right now. Please try again in a moment." (503). The session
  lookup passes it on instead of treating staff as signed out, which would have sent them to the sign-in page.
- Tested by freezing the local Postgres mid-request: the read waited 8 s, was retried, timed out again at 16 s,
  answered 503, and both counters showed on Website status.
- **Speed:** responses on the admin and POS sites and `/api/health` carry `Server-Timing` (`db` = database time and
  query count, `app` = total), readable in the browser's network panel. The Worker uses Smart Placement
  (`wrangler.jsonc`), so Cloudflare can run it close to the database when that is faster than close to the visitor.
