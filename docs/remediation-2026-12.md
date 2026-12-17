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
