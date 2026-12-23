# Production operations

## Runtime topology

The production application is deployed as a Cloudflare Worker (via `@opennextjs/cloudflare` / `npm run deploy`) at https://yallahaul.com (and www, which redirects to it). The database is Neon PostgreSQL, reached through Prisma's Neon driver adapter (`lib/prisma.ts`; each request's connections are closed when it ends). The Worker reads `NEON_DATABASE_URL`; the deploy job uploads it with each version from the GitHub secret of the same name.

There is no runtime dependency on Netlify, Render, MongoDB or Prisma Accelerate. All were used earlier in this project's history; the store moved from MongoDB to Neon PostgreSQL on 2026-10-09 (every table copied and verified, then switched over).

## Checkout

Checkout is server-authoritative: prices, coupons, shipping, tax, and inventory are recalculated on the server. Duplicate cart lines are merged before stock validation. Clients should send a stable `X-Idempotency-Key` for retries; the checkout endpoint returns the existing order when the same key is reused.

## Tax

Admin > Tax manages per-country tax rates (`TaxRate`), the same shape as Shipping's zones: a name, a comma-separated list of ISO country codes (or `*` for a fallback zone), a percent rate, and active/inactive. At checkout, `lib/pricing.ts`'s `getTaxRatePercent(country)` resolves in this order: an active zone whose country list contains the destination country, then an active `*` wildcard zone, then Settings > Shipping's "Default tax rate" field (the original single global rate, kept as the ultimate fallback so upgrading never silently drops an already-configured rate to 0%). Zones take priority over that fallback the moment any are configured.

## Inventory

- Variant inventory is used when dedicated rows exist.
- If a variant has no dedicated inventory rows, product-level rows act as the shared inventory pool.
- `trackInventory=false` skips reservation.
- `continueSellingWhenOutOfStock=true` skips reservation.
- Reservations are recorded as inventory movements and are released on cancellation or expiration.
- Shipping/delivery fulfillment converts reservations into stock deductions.
- `InventoryItem.locationId` is a real foreign key to `StoreLocation` (managed in Admin > Operations), not a free-text field. Inventory transfers and purchase order receiving move stock by matching `locationId`, not by name, so renaming a location no longer silently orphans the inventory rows tagged with its old name.

## Expired reservations and other scheduled jobs

There is **one scheduler**: the main app Worker's own Cron Triggers (`wrangler.jsonc` "triggers", handled by
`scheduled()` in `worker.ts`). No other Worker runs jobs.

| Cron | What runs |
| --- | --- |
| `37 5 * * *` (daily, UTC) | `/api/internal/daily`: the owner's morning summary, review requests, reminders |
| `*/15 * * * *` | `/api/internal/order-watch` (only while an order is waiting and outside quiet hours); at the top of each hour, while there is work (a card checkout or a failed message sets the marker in the media bucket, `lib/hourly-jobs.ts`) and every 6 hours regardless: `/api/internal/reconcile-refunds`, `/api/internal/release-expired-reservations`, `/api/internal/retry-outbox`, `/api/internal/hourly-idle` |

The cron calls each job inside the same Worker with `POST` and a per-instance random key (`x-internal-job`,
`lib/internal-job.ts`); no secret is stored for it. A job can also be run by hand with `POST` and
`Authorization: Bearer $CRON_SECRET` (if `CRON_SECRET` is set).

`/api/internal/release-expired-reservations` cancels **card** checkouts left unpaid at the payment page for over
30 minutes and gives their stock, coupon use, coins and gift-card balance back. It never touches cash on delivery or
bank transfer orders, nor any order whose payment is paid, partly refunded or refunded. Before releasing it asks
the gateway: a card payment that went through without its notification is marked paid instead. Each order is
claimed with a conditional update inside one transaction, so two runs at once never release the same stock twice.
It logs one JSON line per event (`{"job":"release-expired-reservations","event":"run","released":…}`) and answers
500 when every order it tried failed, which reaches the owner's job-failure alert.

**Retired:** the stand-alone `ecommerce-pro-release-expired-reservations` Worker (it called the job with `GET`, which
the job stopped accepting, so it failed every 30 minutes without doing anything). Its code is removed. If it is still
deployed, delete it in the Cloudflare dashboard (Workers & Pages › ecommerce-pro-release-expired-reservations ›
Settings › Delete); until then the job answers its `GET` with 410 and logs `legacy-scheduler`.

## Payment integration

The app keeps payment processing provider-neutral. A trusted gateway can call `POST /api/internal/payment-status` with:

- `Authorization: Bearer $PAYMENT_WEBHOOK_SECRET`
- `orderId`
- `status` (`UNPAID`, `PENDING`, `PAID`, `FAILED`, `REFUNDED`, or `PARTIALLY_REFUNDED`)
- `amount` for successful payments
- `externalId` for webhook idempotency
- optional `provider`

The endpoint rejects mismatched successful amounts, ignores stale status updates, and ignores duplicate external transaction IDs.

## Transactional email

Order confirmations and password reset emails are sent through [Resend](https://resend.com)'s HTTP API (`lib/email.ts`), chosen because Cloudflare Workers cannot open raw SMTP sockets. Set `RESEND_API_KEY` and `EMAIL_FROM` (a verified sender address/domain in the Resend dashboard) to enable sending. In production `EMAIL_FROM` is in `wrangler.jsonc` `vars` (`Yalla Haul <orders@yallahaul.com>`; yallahaul.com is verified in Resend), and `RESEND_API_KEY` is a Worker secret: set in the Cloudflare dashboard, or kept as the `RESEND_API_KEY` GitHub Actions secret, which the deploy job uploads with each version (left out when that secret is empty, so a dashboard-set key is never overwritten); without them, `lib/email.ts` logs a warning and no-ops instead of failing the request that triggered it — checkout and password reset both work regardless, they just won't email anyone until these are configured.

- Order confirmation sends once a payment method's order is truly placed: immediately for COD, bank transfer, and wallet orders, and on the `PAID` webhook event for card orders. It respects the "Order confirmation" toggle in Admin → Settings → Email (`email.customerOrder`, enabled by default).
- Password reset emails send unconditionally when `APP_URL`/`NEXT_PUBLIC_SITE_URL` is set, independent of that toggle (a security-relevant flow, not a marketing one).
- "Fulfillment / tracking" (`email.fulfillment`): `sendFulfillmentEmail` goes out when an order is marked shipped/fulfilled from the admin (with its tracking details).
- "Bank transfer payment received" (`email.paymentReceived`): `sendPaymentReceivedEmail` goes out when staff mark a bank transfer order as paid (admin or app "Mark as paid"), with the amount and the order link. Not sent for cash collected on delivery or card payments.
- "Abandoned checkout recovery" (`email.abandonedCheckout`): `sendAbandonedCheckoutEmail` sends the "pick up where you left off" email with the cart-restoring link. It is sent by staff from Admin → Abandoned checkouts (not on a timer); the toggle turns that sending off entirely.

## Customer notifications (web push)

A few seconds after a visitor opens the store, a small box asks whether they want offers and order updates (`components/push-opt-in.tsx`; rules in `lib/push-opt-in.ts`). The browser's own permission prompt only appears after they tap **Yes**. "Not now" hides the box for 30 days. It never shows in the admin, on checkout, or on Account → Notifications, which has its own switch.

- **Who can sign up:** anyone; no account is needed. Devices are saved in the `PushSubscription` table by the public `/api/push/subscribe` endpoint. That endpoint is rate limited and only accepts real push-service addresses. A signed-in customer's device is linked to their account.
- **Sending:** Admin → Push campaigns sends to every saved device. A device whose push service answers 404/410 is deleted automatically.
- **Admin controls:** the same page has the "Ask visitors on the website" switch (setting `push.askVisitors`, on unless set to `false`) and the number of devices a campaign reaches.
- **Staff alerts are separate:** staff order alerts still use Setting rows (`push.subscription.*`).
- **iPhone:** iPhone Safari only supports web push for sites added to the Home Screen as an app. The popup stays hidden wherever the browser lacks the Push API.

## Outbound webhooks

Admin → Operations lets a store owner register endpoints (`WebhookEndpoint`) for `order.created`, `order.updated`, `order.fulfilled`, `product.updated`, `inventory.updated`, and `customer.created`. `lib/webhooks.ts`'s `dispatchWebhookEvent(topic, payload)` fires on the matching real-world action (order placed, admin order status change, product save, inventory adjustment, customer registration) to every `ACTIVE` endpoint subscribed to that topic.

- Delivery is a single POST with body `{ topic, payload, sentAt }` and an `X-Webhook-Signature` header: HMAC-SHA256 of the raw request body, keyed with the endpoint's own secret (shown once at creation). Verify it by recomputing the same HMAC over the raw body.
- There is no retry queue — a failed delivery is recorded (`lastStatus`/`lastError`/`lastSentAt` on the endpoint) and dropped. An integrator whose endpoint has downtime needs to poll the relevant admin API to catch up rather than rely on redelivery.
- Dispatch is fire-and-forget from the caller's perspective (`void dispatchWebhookEvent(...).catch(...)`) so a slow or unreachable third-party endpoint never blocks checkout, admin saves, or registration.

## Admin order lifecycle

`/api/admin/orders/:id` supports authenticated order viewing and controlled status updates. Cancelling an order releases reservations. Moving an inventory-tracked order to `SHIPPED` or `DELIVERED` fulfills its reserved stock exactly once.

## Visitor analytics (Admin > Live visitors)

`components/visitor-tracker.tsx` reports each store page view and a heartbeat (every 45 s while the page is on screen) to `/api/analytics/visit`. One row per visit (`VisitorSession`, a visit ends after 30 minutes without activity) and one per page viewed (`VisitorPageView`). The admin page and the dashboard read them through `lib/visitor-report.ts`.

- **Not counted:** the admin, the theme editor preview, anyone signed in as staff, and robots (recognised by their User-Agent, `lib/visitor-agent.ts`).
- **Privacy:** no IP address and no GPS are stored. Kept: the page (without its query string), where the visitor came from (`lib/visitor-source.ts`), the approximate country and city Cloudflare reports, and the kind of device. The visit cookie `yh_sid` is random, HttpOnly and lasts 30 minutes; `yh_rv` (90 days) only says "came before".
- **Live map:** soft blue circles are visitors' APPROXIMATE places (the network's position rounded to about 10 km, `lib/visitor-map.ts`), never a street. Solid red pins are exact spots that shoppers chose to share at checkout ("Share my exact location") and who have not ordered yet (`AbandonedCheckout.pinLat/pinLng`, kept with the town and area they typed); only staff with the unfinished-checkouts permission receive them. Map tiles come from OpenStreetMap (attribution shown); the page's content-security-policy already allows https images.
- **Retention:** visits 90 days, page views 30 days; the daily job deletes older rows.
- **Database hours:** the admin page refreshes only while it is on screen. Pages stop reporting after 5 minutes without touch.

## Team notices (Admin > Team notices)

A short message from the owner or a manager that every staff member sees at the top of every admin page (`components/team-notices.tsx`), optionally with a phone alert to staff devices that turned notifications on (`sendTeamNoticePush`). Rules: `lib/team-notices.ts`.

- **Who:** staff with the "Post team notices" permission (`notices.manage`: owner, admins, managers, or a custom role) write and remove notices; every staff member reads them. Customers and the public never see them.
- **Limits:** 300 characters, 5 showing at a time, kept 1 day / 3 days / 7 days or until removed; at most 10 posts per person per hour (the phone alert reaches the whole team). "Got it" hides a notice on that device only.
- **Storage:** one setting (`team.notices`), so there is no table. The launch clean-up deliberately leaves it (it only deletes a fixed list of test-data settings); remove test notices on the Team notices page. Pages that are already open keep the banner up to date themselves: they ask `GET /api/admin/notices` when the app is opened or switched back to, on every page change, when a notice's phone alert arrives (the service worker `public/sw.js` tells open pages) and every 2 minutes while on screen (never while hidden), at most once every 15 seconds.

## Order-day alerts

These alerts reach the owner on the phone (web push) and by email, switched on or off in Settings > Notifications > Order problems:

- **A customer could not place an order.** Sent from `app/api/checkout/route.ts` when an order fails with an unexpected error (not a normal "out of stock" or "wrong details" answer). At most one every 20 minutes; the text never carries customer details.
- **An order is waiting.** A new cash or transfer order not confirmed after N minutes (default 60, 0 = never). No reminders from 11 pm to 8 am store time; they wait for the morning.
- **The store is slow to answer.** Three requests in 10 minutes that had not started to answer after 20 seconds (a stuck database or outside service), counted even when the shopper gave up. At most one every 6 hours.
- **Customers may not be able to order.** At least 5 tries to order refused in 30 minutes, by at least 3 different visitors, with no order going through in that time: checkout itself is likely blocked (a setting or a change). The alert quotes what shoppers were told. At most one every 6 hours.
- **The store is answering with errors** and **A scheduled job failed** follow the same switch (docs/server-error-alerts-2026-11.md, docs/backend-alerts-2026-11.md).

The Worker counts hung requests, refused checkouts and server errors itself, in small files in the media bucket (`ops/hung-requests.json`, `ops/checkout-refusals.json`, `ops/server-errors.json`), so the counts survive a failing database; every report also goes in the activity log. The Monday weekly report ends with a "Store health" section built from them and the activity log. Rules: `lib/production-watch.ts`; details: docs/production-watch-2026-12.md.

The waiting-order check costs no database hours when nothing is waiting. Checkout writes a small marker file (`ops/order-watch.json`, in the media bucket, never public) when an order arrives. The Worker's 15-minute cron (`wrangler.jsonc` "triggers") reads only that file; only if it says "watching" and it is daytime does it call `/api/internal/order-watch`, which asks the database. The daily job re-arms the watch if an order is waiting, in case the marker file was lost. Rules: `lib/order-watch.ts`.

## Health check

`GET /api/health` is the production health endpoint. It runs one tiny database query (timing out after 8 s) and returns HTTP `200` with `{ ok: true }` when the app and database are healthy, or HTTP `503` when the database is unreachable or too slow. Each call wakes the Neon database if it was asleep (Neon's free plan counts compute hours), so an uptime monitor should call it about hourly and check `/robots.txt`, which needs no database, every few minutes.

## Monitoring

- **Site down:** Better Stack (free plan, the owner's account) checks `https://yallahaul.com/robots.txt` every 3 minutes (no database) and `https://yallahaul.com/api/health` every 30 minutes (wakes the database, so not more often), and emails the owner when either fails.
- **Database hours:** `.github/workflows/neon-usage.yml` runs `scripts/neon-usage.ts` every morning (08:41 Beirut). It reads the store project's compute hours for the current period from the Neon API and fails, so GitHub emails the owner, once 70% of the free plan's 100 hours are used, or earlier when the pace would use them up before the period ends. It needs the `NEON_API_KEY` GitHub Actions secret (Neon Console → Account settings → API keys). When it fires: move Neon to the Launch plan (pay per use) or reduce what keeps the database awake.
  - **Where the owner hears about it:** besides the GitHub email, the morning summary (email and phone notification) gets one line, "Database hours: 55.5 of 100 used", once half the hours are used or the pace would use them up early (`lib/database-hours.ts`, read through the Website status loader, so it needs `STATUS_GITHUB_TOKEN`; when GitHub cannot be read the line is simply left out). The Launch checklist has a step "Database plan chosen for real visitors" that shows the same numbers.
  - **Why it matters at launch:** the smallest database size is a quarter of a compute unit, which is about 6 hours a day when visitors keep it awake around the clock, so Neon Free's 100 hours last roughly two weeks of real traffic. Move to the pay-as-you-go plan before launching.
- **Backups:** below. Failed scheduled runs of either workflow email the owner through GitHub.
- **Website status page:** Admin → Website status (`/admin/website-status`, owner only: `settings.manage`) shows all of it in one place, each card loading on its own (`lib/website-status.ts`):
  - Database: size against Neon Free's 1 GB, biggest tables, orders/customers/admin changes, latest admin activity, and the database hours from the last daily check's log.
  - Backups: when the last nightly copy was made, its size and whether its restore check passed, from that run's log.
  - Website & hosting: Worker requests and errors per day and this month (Cloudflare GraphQL analytics), image storage in R2 (`MEDIA_BUCKET`), and when this version went live (`CF_VERSION_METADATA`).
  - Emails: sent / failed / not sent, from the `EmailLog` table that `lib/email.ts` writes on every attempt, against Resend Free's 100 a day and 3,000 a month.
  - Uptime: each Better Stack monitor's state and 30-day uptime.
  - GitHub: the last deploy, backup and database-hours runs.

  The read-only keys it uses are GitHub Actions secrets that the deploy job uploads to the Worker (each left out while unset; that card then says "Not connected yet"):
  - `STATUS_GITHUB_TOKEN`: a fine-grained token for this repository only, with "Actions: Read".
  - `CLOUDFLARE_STATUS_TOKEN`: an API token with only "Account Analytics: Read"; together with `CLOUDFLARE_ACCOUNT_ID`.
  - `BETTERSTACK_API_TOKEN`: an Uptime API token.

  `NEON_API_KEY` and the deploy token (`CLOUDFLARE_API_TOKEN`) deliberately never go to the Worker: either could delete things.

## Backups

`.github/workflows/database-backup.yml` copies the whole database every night (03:17 Beirut) with `pg_dump`, restores the copy into a throwaway PostgreSQL in the same run and compares the row count of every table with the live database, then keeps it in the private R2 bucket `ecommerce-pro-backups` (`yallahaul-YYYY-MM-DD.dump`; a lifecycle rule deletes copies older than 30 days). A failed run emails the owner through GitHub. It can also be started by hand (Actions → Database backup → Run workflow). Neon's own instant restore covers only the last 6 hours on the free plan.

To restore: `npx wrangler r2 object get ecommerce-pro-backups/yallahaul-YYYY-MM-DD.dump --remote --file backup.dump`, then `pg_restore --no-owner --no-privileges -d <new database> backup.dump` into a new Neon branch or database, and only switch the store to it after checking it.

## Database in production

Production startup/build configuration rejects a missing or unconfigured `DATABASE_URL` in production — `lib/prisma.ts` throws instead of silently falling back to in-memory mock data (that fallback, including its seeded demo admin account, is only ever reachable outside production). The application therefore cannot silently serve fake data if the database client fails to initialize.

## Media uploads (R2)

Cloudflare Workers has no writable/persistent local filesystem, so the admin "Add file" upload flow (`POST /api/admin/media/upload`) stores images in an R2 bucket bound as `MEDIA_BUCKET` in `wrangler.jsonc`, and serves them back through `GET /api/media/[key]` (R2 objects have no public URL of their own without a custom domain on the bucket). Outside Workers — plain `next dev` with no R2 binding available — it falls back to writing into `public/uploads`, since a real filesystem exists there; that fallback throws instead in production if the binding is missing, the same fail-loud pattern used for a missing `DATABASE_URL`.

The R2 bucket itself must be created once before the first deploy (a `wrangler.jsonc` binding referencing a bucket that doesn't exist yet fails `wrangler deploy`):

```
npx wrangler r2 bucket create ecommerce-pro-media
```

No separate secret is needed — R2 bindings are declared in `wrangler.jsonc`, not set via `wrangler secret put`.

## SEO and security

- `/robots.txt` excludes admin, API, and account paths.
- `/sitemap.xml` is generated dynamically from active products and published content.
- Security response headers are configured in `next.config.ts`.
- Set `NEXT_PUBLIC_SITE_URL` to the canonical HTTPS site URL.
- Set strong generated values for `AUTH_SECRET`, `CRON_SECRET`, and `PAYMENT_WEBHOOK_SECRET`.

## Cloudflare Worker secrets

Cloudflare Workers don't share environment variables with any other platform — nothing carries over automatically from a previous Netlify or Render deployment. Set each of these with `npx wrangler secret put <NAME>` (run from the repo root, so it targets the main app worker configured in `wrangler.jsonc`):

- `NEON_DATABASE_URL` — not set here: the deploy job uploads it with each version from the `NEON_DATABASE_URL` GitHub Actions secret (the Neon pooled connection string). Migrations run against the direct (non-pooled) address in the same job, before the new version goes live.
- `AUTH_SECRET`
- `CRON_SECRET` (optional: only to run a scheduled job by hand with `Authorization: Bearer`; the cron itself needs no secret)
- `PAYMENT_WEBHOOK_SECRET`
- `AREEBA_WEBHOOK_SECRET` — the gateway's notification secret, set once webhooks are enabled in Merchant Administration and a test order shows the webhook accepted by the header. Not the same as `PAYMENT_WEBHOOK_SECRET`. See `docs/owner-decisions-2026-11.md`.
- `NEXT_PUBLIC_SITE_URL`
- `RESEND_API_KEY` and `EMAIL_FROM` — optional but recommended; without them, order confirmation and password reset emails silently no-op (see "Transactional email" above)
- Other configured payment, notification, branding, and admin variables used by the application (see `.env.example`)

Non-secret `NEXT_PUBLIC_*` build-time values can instead go in `wrangler.jsonc`'s `vars` if preferred, since they aren't sensitive.

## Encryption keys and rotating AUTH_SECRET

Two different jobs, two different secrets:

| Secret | What it does | If it changes |
| --- | --- | --- |
| `AUTH_SECRET` | Signs sessions, signed links (order view, payment return, unsubscribe) and the 2-step sign-in ticket. | Everyone is signed out and older signed links stop working. Nothing stored is lost. |
| `DATA_ENCRYPTION_KEY` (optional) | Encrypts secrets kept in the database: staff 2-step secrets, the payment gateway's API password, the Meta and WhatsApp access tokens. | Values sealed with it can only be read while it (or `DATA_ENCRYPTION_KEY_PREVIOUS`) still holds that key. |

**Until `DATA_ENCRYPTION_KEY` is set, nothing changes**: those values stay encrypted with a key derived from `AUTH_SECRET` ("v1"), exactly as before, and changing `AUTH_SECRET` would still make them unreadable. Values already stored as "v1" stay readable after the new key is added; new and re-saved values use the new key ("v2", which names its key by a short fingerprint, never the key itself). Nothing rotates or re-encrypts on its own.

### Adding the encryption key (once)

1. Make a key: `openssl rand -hex 32`. Keep a copy in the password manager: without it, values sealed with it cannot be read.
2. Cloudflare dashboard, Workers & Pages, `ecommerce-pro`, Settings, Variables and Secrets: add a **secret** `DATA_ENCRYPTION_KEY` with that value. (Do not change any other secret.)
3. Move the stored secrets onto it. First a dry run, then the real run (`CRON_SECRET` must be set on the Worker for this):
   ```
   curl -X POST -H "Authorization: Bearer $CRON_SECRET" "https://yallahaul.com/api/internal/reseal-secrets?dryRun=1"
   curl -X POST -H "Authorization: Bearer $CRON_SECRET" "https://yallahaul.com/api/internal/reseal-secrets"
   ```
   No terminal (on a phone): GitHub, Actions, "Move stored secrets to the encryption key", Run workflow (dry run is
   ticked by default; untick it for the real run). It needs the repo secret `CRON_SECRET` with the same value as the
   Worker's. The result shows on the run's summary page.
   The answer is counts only: `moved`, `alreadyCurrent`, and `unreadable` (a value that cannot be opened is left exactly as it was; re-enter it in Settings, or have that staff member re-enroll 2-step). Running it again is harmless.
4. From then on `AUTH_SECRET` can be rotated without losing stored secrets (see below).

### Rotating the encryption key

1. Make a new key. In Cloudflare, set `DATA_ENCRYPTION_KEY_PREVIOUS` to the **current** key and `DATA_ENCRYPTION_KEY` to the new one. Both are read, so nothing stops working.
2. Run `/api/internal/reseal-secrets` as above until `moved` is 0 and `unreadable` is 0 (or explained).
3. Only then delete `DATA_ENCRYPTION_KEY_PREVIOUS`. Deleting it earlier makes the values still sealed with it unreadable.

### Rotating AUTH_SECRET

Do not change `AUTH_SECRET` casually:

- **Every signed-in customer and staff member is signed out** (session tokens are signed with it).
- **Signed links stop working**: order view links from checkout and the card-payment return, and the unsubscribe links in marketing email.
- **The admin 2-step sign-in ticket** (10 minutes) is invalidated; staff just start the sign-in again.
- **Only if `DATA_ENCRYPTION_KEY` is not set up yet (or `reseal-secrets` still reports values to move)**: stored secrets sealed the old way become unreadable: the Meta and WhatsApp tokens, the payment settings, and each staff member's 2-step secret (staff must enroll again). Set up the encryption key first and this item goes away.

Before rotating, run `reseal-secrets?dryRun=1` and confirm `moved` is 0 in both groups. After rotating, confirm one staff member can sign in and Settings shows no unreadable-secret warnings.

## Automatic deploy on merge to main

`.github/workflows/ci.yml`'s `deploy` job runs `npm run deploy` (which builds and runs `wrangler deploy`) after the `quality` job passes, on every push to `main`. There is no other deploy trigger — merging a PR does not deploy anything on its own; it only reaches the live site once this job runs on `main`.

This job needs its own GitHub Actions repo secrets (Settings → Secrets and variables → Actions), separate from the Cloudflare Worker secrets above:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with Workers Scripts (Edit) and Workers R2 Storage (Edit) permissions for this account. Create one at the Cloudflare dashboard under My Profile → API Tokens.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID that owns the `ecommerce-pro` Worker (shown on the Cloudflare dashboard's Workers & Pages overview). Only strictly required if the API token has access to more than one account, but harmless to always set.

Without `CLOUDFLARE_API_TOKEN` set, the `deploy` job fails fast with a clear error instead of silently no-opping.

## Before final production sign-off

1. Set the `NEON_DATABASE_URL` GitHub Actions secret to the Neon pooled connection string.
2. Set the remaining secrets listed above via `wrangler secret put`.
2b. Set the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions repo secrets so merges to `main` deploy automatically (see "Automatic deploy on merge to main" above).
3. Deploy with `npm run deploy` and confirm it completes successfully.
4. Verify `GET /api/health` returns healthy (the Neon database is reachable).
5. Verify `GET /api/products`, authentication/session, navigation, storefront settings, and the critical checkout read paths.
6. Test COD checkout with stock, shared inventory, variants, coupons, cancellation, and fulfillment.
7. Test payment webhooks with duplicate and out-of-order events.
8. Verify the main Worker's two Cron Triggers (`37 5 * * *`, `*/15 * * * *`) are listed under Workers & Pages › ecommerce-pro › Settings › Triggers, and that no `ecommerce-pro-release-expired-reservations` Worker exists.
9. Verify `/robots.txt` and `/sitemap.xml` on the production domain.
10. Create the `ecommerce-pro-media` R2 bucket (`npx wrangler r2 bucket create ecommerce-pro-media`) before the first deploy, and verify an admin file upload from `/admin/media` round-trips (uploads, then loads back via its `/api/media/[key]` URL).
11. Set `RESEND_API_KEY` and `EMAIL_FROM`, then verify a real order confirmation and a real password reset email both arrive.
12. If this is an existing deployment with prior inventory data, run `scripts/backfill-inventory-locations.mjs` once (see "Inventory" above) to migrate legacy free-text locations onto real `StoreLocation` records.
13. Before turning maintenance mode off, the owner works through Admin › Launch. The December 2026 walkthrough (bank transfer and cash on delivery orders, emails, driver, WhatsApp link, SEO) and what it left for the owner: docs/launch-readiness-2026-12.md.

## Meta events sent from the server (add to cart, checkout start, purchase)

- The browser pixel and the server both report **AddToCart**, **InitiateCheckout** and **Purchase** to Meta, with the same event id, so Meta counts each once. Sales and carts still count when a shopper's browser blocks the pixel.
- The server side needs a Pixel ID and an access token (Settings > Tracking). Without them nothing is sent and nothing breaks.
- `POST /api/analytics/meta` receives the cart and checkout reports. It checks the input, ignores robots and staff, is rate limited (60 a minute per address), stores nothing, and forwards to Meta after answering the shopper.
- Meta's match score uses what the server adds: the shopper's address and browser, the Facebook cookies (`_fbp`, `_fbc`) and the store's anonymous visitor id (hashed). No name, phone or email is sent with cart and checkout events; a purchase still sends the hashed email and phone as before.
- The saved access token is read from the database at most once a minute (in memory), so these reports do not wake the database by themselves.
- To check it live: Settings > Tracking > test event code, then Meta Events Manager > Test events. Each event should show "Browser and Server" with a matching event id and be marked deduplicated.
- `META_GRAPH_BASE_URL` exists only so tests can point at a stand-in server. Never set it in production.
