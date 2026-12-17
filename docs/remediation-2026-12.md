# Production remediation, December 2026

The record of the remediation mission: each issue, its severity, the fix and how it was proven. Code comments that
cite this file point at the matching section.

## P0-A Inventory and preorder integrity (commit f79a0d14)

- **Oversell (critical).** `reserveStock` checked free stock on rows read before the transaction, then incremented
  `reserved` unconditionally. Two checkouts could both pass the check; a test reserved 5 units against 2 on the shelf.
  Now every take is one guarded SQL statement (`lib/inventory.ts` `takeFreeUnits`:
  `UPDATE ... WHERE quantity - reserved >= n`), on rows re-read inside the transaction.
- Stock transfers take from the source with the same guard; a product edit or CSV import that sets a shelf count can no
  longer drop it under what is reserved (`setShelfQuantity`).
- Pre-order products always check out, wherever stock is decided (`sellsWithoutStock`).
- Proof: `tests/db/inventory-concurrency.dbtest.ts` (25 buyers for 5 units, stale reads, transfer vs sale, edits).

## P0-B Transaction reliability (commit ab432bb1)

- **Partial writes (critical).** When the database could not start a transaction, `runInteractiveTransaction` fell
  back to running the steps one by one for 10 minutes, so a failure half-way left half an order. That fallback is
  gone: a transaction is retried (3 attempts, short backoff, also for write conflicts), and if it still cannot start
  the caller gets a 503 and nothing is written. A transaction that timed out part-way is never re-run.
- Proof: `tests/transactions.test.ts`, `tests/db/transactions-failsafe.dbtest.ts`.

## P0-C Areeba payment verification (commit e5194f15)

- **Paid without money (critical).** AUTHORIZED, PARTIALLY_CAPTURED and other statuses could mark an order paid, and
  the amount and currency were not compared. Now an order is paid only when the gateway reports a capture of exactly
  the order total, in its currency (`lib/payments.ts` `verifyGatewayPayment`). Anything else that holds money is
  flagged for staff review (`flagPaymentForReview`), not paid and not released.
- A card session can no longer be opened for a zero, negative or fractional amount; zero-total invoices answer 409.
- Proof: `tests/payment-verification.test.ts`, `tests/db/payment-verification.dbtest.ts`.

## P0-D SVG through the image proxy, P0-E refund authorization (commit da7a4262)

- The image proxy refuses SVG/XML, sniffs the bytes, serves only raster types, with a sandboxing CSP.
- Every path that refunds money (returns, cancelling a paid order, order edits) needs a recent sign-in confirmation;
  order edits also need the `orders.refund` permission.
- Proof: `tests/image-proxy-svg.test.ts`, `tests/refund-authorization.test.ts`, plus a live local check.

## P1-A Webhook SSRF (phase 6)

- Outgoing webhooks could target any HTTPS address, including private, loopback and cloud metadata addresses, and
  followed redirects. `lib/outbound-url.ts` now decides which addresses are public (IPv4 and IPv6 private, loopback,
  link-local, CGNAT, documentation, multicast and mapped ranges; internal names; numeric IP spellings; credentials;
  non-standard ports). Webhooks are checked when saved and again before every delivery, including what the name
  resolves to at that moment, and redirects are never followed. The image proxy and product import use the same rules.
- Limit: on Cloudflare Workers, `fetch` resolves the name itself, so the address cannot be pinned between the check
  and the request. A name that flips to a private address in that window is a residual risk; Workers cannot reach the
  store's private network in any case.

## P1-B Product PATCH errors (phase 6)

- The product edit answered every error with its raw message and status 400, so database and runtime messages reached
  the browser. Duplicates still answer 409 with the field; everything else goes through `routeError`: 401, 403, the
  person's own message with its status, or a generic 500 that is logged, never shown.

## P1-C Legacy Areeba webhook token (phase 6)

- Before `AREEBA_WEBHOOK_SECRET` is set, the notification URL carries a static token derived from `AUTH_SECRET`; it
  never expired. Once the secret is set, that token is accepted only for a payment whose newest card record is under
  24 hours old (payments in flight at the switch); after that only the `X-Notification-Secret` header is accepted.
  A notification never decides the outcome anyway: the gateway is always asked.
- Neither the secret nor the token is logged. Set `AREEBA_WEBHOOK_SECRET` in Cloudflare (see `PRODUCTION-OPS.md`).

## P1-D Historical profit (phase 7)

- Online, manual, draft and edited orders did not record what a unit cost when it was sold (only till sales did), so
  Reports > Profit and Analytics priced every past sale at today's `Product.costPrice`. Changing a cost rewrote the
  history. Every order line now records `OrderItem.unitCost` when it is created (checkout, free gift, manual order,
  draft completion, order edit, till), and both reports use it. Lines sold before this change have no recorded cost
  and still use the current cost; that cannot be recovered after the fact. No migration: the column already existed.
- Proof: `tests/historical-cost.test.ts`, `tests/db/order-atomicity.dbtest.ts`.

## P1-E Pre-order in the product spreadsheet (phase 7)

- The CSV export and import had no pre-order columns, so a round trip could not set or keep them. `Pre-order` (Yes/No)
  and `Pre-order note` are now exported, imported, shown in the import plan, and changed only when the file has them.
- Proof: `tests/catalog-csv.test.ts`.

## P1-F Order number, payment record, order and stock together (phase 7)

- Verified: every order path (checkout, manual, draft, till) writes the order, its lines, its stock and its payment
  record in one transaction, and since P0-B a transaction is all or nothing. Order numbers come from one atomic
  counter statement, so they never repeat; a failed checkout leaves a gap in the numbers, by design. The card session
  record is written after the gateway call (it cannot be inside a database transaction); if that fails, the order is
  cancelled and its stock, coupon, coins and gift card come back in one transaction.
- Proof: `tests/db/order-atomicity.dbtest.ts` (30 numbers at once, a checkout failing part-way, two orders racing for
  the last unit).

## P2 SEO, caching, images, CSP, environment (phase 8)

- **noindex on private pages (fixed).** Cart, checkout, order, order lookup, pay-invoice, account and admin sign-in
  pages had no noindex, and robots.txt listed only a few of them. `lib/private-paths.ts` now names every private page;
  the proxy sends `X-Robots-Tag: noindex, nofollow` on them, and robots.txt disallows each one and its `/ar` address
  (exact paths, so `/cart` never hides a public `/cartoons`).
- **`.env.example` (fixed).** Added every variable the running store reads that was missing: `ADMIN_HOST`,
  `POS_HOST`, `DATA_ENCRYPTION_KEY(_PREVIOUS)`, `NEON_DATABASE_URL`, `APP_URL`, the assistant and status-page keys,
  and the test-only API base overrides (marked as such). Script-only and CI-only variables are not listed.
- **`force-dynamic` (reviewed, kept).** The storefront pages are rendered per request on purpose: OpenNext here has no
  incremental cache configured, pages depend on the language, maintenance mode and the signed-in shopper, and the
  database is not reachable at build time. Repeated reads are already cached by `lib/storefront-cache.ts` and the edge
  copy of settings (`lib/edge-config.ts`). Turning on ISR would be an architecture change, outside this mission.
- **Images (reviewed, done earlier).** `docs/speed-images-2026-12.md`: priority and lazy loading, Cloudflare-resized
  copies; product page LCP 5.9 s to 1.4 s on a throttled phone.
- **CSP (reviewed, kept).** A nonce per request with `strict-dynamic` (the `https:` and `'unsafe-inline'` entries are
  only fallbacks for old browsers that ignore nonces), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors
  'none'`, form posts only to the store and Areeba, plus HSTS, nosniff, X-Frame-Options and Permissions-Policy.
  Narrowing `connect-src`/`frame-src` from `https:` to a list of hosts needs a browser audit of every tracking and
  payment integration first; it is listed under follow-ups, not changed blind.

## Regression finding: refunds from the Android app (phase 9)

- Since P0-E, cancelling a paid order needs a recent password or 2-step confirmation. The Android admin app signs in
  with a bearer token and has no confirmation screen yet, so from the app that cancel now always answers 403. It used
  to answer with "Confirm it is you to continue.", which the app shows with nothing to press. The app now gets
  "Refunds need you to confirm it is you, which the app cannot do yet. Do this from the admin website." The order is
  left untouched. Cancelling an unpaid order (no refund) from the app works as before.
- Verified live on the built Worker with a real mobile token: paid order 403 and unchanged, unpaid order cancelled.
- Fixed in app 1.1.0 (versionCode 2): when the server answers REAUTH_REQUIRED, the app asks for a 2-step code or the
  password ("Confirm it's you"), sends it to the same `/api/admin/reauth` the website uses (same rate limit, same
  audit entry, marked `via: app`), and gets back a 10-minute confirmation token instead of a cookie. The app keeps it
  in memory only, sends it in the `X-Reauth` header to the store only, and retries the refund once. A wrong password
  there is a 401 that does not sign the person out. The server reads the header only for app requests (no browser
  session), so the website keeps its own cookie confirmation. App versions before 1.1.0 get "Refunds need you to
  confirm it is you. Update the app, or do this from the admin website."
- Verified live on the built Worker with a real mobile token: refused (403) before confirming; wrong password 401;
  forged token refused; after confirming, the paid order is cancelled and refunded; a browser session sending the
  header is still asked to confirm. Android: debug build, 26 of 26 unit tests.
