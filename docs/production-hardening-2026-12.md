# Production hardening and bug-fix audit (December 2026)

Branch `claude/production-hardening`, from `main` after #684. Nothing was deployed, no production secret or record
was touched, and there is no database migration.

## Issues found and fixed

| # | Severity | Issue | Fix | Proven by |
| --- | --- | --- | --- | --- |
| 1 | **Critical** | Simultaneous "payment failed" reports (the return redirect plus gateway webhooks) each released the order's stock and restored its coupon, coins and gift card. With other orders holding stock on the same item, stock went back several times (overselling). | `markOnlinePaymentFailed` claims the cancellation first with one conditional write; only the winner gives anything back (`lib/payment-outcome.ts`). | `tests/db`: on real PostgreSQL the old code transitioned 3 of 6 racing reports, in 3 of 3 runs; the new code transitions exactly 1 and releases stock once. |
| 2 | **High** | Simultaneous "paid" reports each sent the confirmation email, the Meta purchase report and the `order.updated` webhook. | `markOnlinePaymentPaid` claims the transition with `updateMany … paymentStatus: { not: 'PAID' }` first. | Same: old 3 of 6, new 1 of 6. |
| 3 | **High** | Sign-in and code limits fell back to each Cloudflare isolate's own memory when the database was unreachable, so the limit multiplied by the number of isolates exactly when the store was degraded. | `consumeDurableRateLimit(…, { failClosed: true })` and `durableLimitReached(…, { failClosed: true })` refuse (HTTP 429, retry in 30 s) when the shared count cannot be read, on 22 guessable endpoints: customer, admin and mobile sign-in, 2-step code, enrol, re-auth, WhatsApp phone codes, reset-password token use, password change, account delete, order lookup (web and assistant). Ordinary forms keep the lenient fallback. | `tests/rate-limit-store-down.test.ts` (a real Prisma client against a closed port). |
| 4 | **High** | The stand-alone scheduler Worker called `GET` on a `POST`-only job every 30 minutes: it failed every time and was a second, confusing scheduler. | Its code is removed; the job answers `GET` with 410 and a log line; one scheduler (the main Worker's Cron Triggers) is documented. **Manual step below.** | `tests/reservation-expiry.test.ts`; 410 confirmed on the local Worker. |
| 5 | **High** | `/api/internal/db-probe` was open to anyone on a rehearsal preview (production database and secrets, reachable URL) and returned full stack traces. | Answers only with the flag **and** a one-off `REHEARSAL_PROBE_TOKEN` made per run by `preview-load.yml` (constant-time compare; 404 otherwise); errors return name and Prisma code only, details go to the Worker log. | `tests/internal-routes-security.test.ts`. |
| 6 | **High** | Stored secrets (staff 2-step secrets, gateway API password, Meta/WhatsApp tokens) were encrypted with a key derived from `AUTH_SECRET`, so rotating `AUTH_SECRET` destroyed them. | Optional `DATA_ENCRYPTION_KEY` (+ `DATA_ENCRYPTION_KEY_PREVIOUS` while rotating); versioned values (`v2` names its key by fingerprint); every existing `v1` value stays readable; a manual, verified `/api/internal/reseal-secrets` moves values over. Nothing changes until the owner sets the key. | `tests/data-encryption.test.ts`; `tests/db` round trip on PostgreSQL (rotate key A→B, drop A, change `AUTH_SECRET`: all values still open). |
| 7 | **Medium** | Rate-limit counter: read-then-write with a separate window reset, so concurrent requests could lose counts. | One `INSERT … ON CONFLICT … DO UPDATE … RETURNING` statement. | `tests/db`: 50 simultaneous tries, limit 7: exactly 7 allowed, 50 counted. |
| 8 | **Medium** | Expired-reservation release read the order and then wrote, so two runs could both release. | Conditional claim inside the transaction; structured JSON logs; 500 when every order failed. | Defensive: the old race did **not** reproduce in local runs; `tests/db` now guards it. |
| 9 | **Medium** | The PostgreSQL staging journeys ran only on pull requests; a push to `main` could deploy without them. | `postgres-staging.yml` is callable; `ci.yml` runs it on `main` and `deploy` needs `[quality, staging]`. | `tests/ci-gates.test.ts`. |
| 10 | **Medium** | `npm run lint` ran the type checker again (no linter). | Oxlint 1.97.0 (dev only, no TypeScript dependency; typescript-eslint does not support TS 7). Bug-class rules fail CI; the existing accessibility/style backlog (773 warnings) is reported, not blocking. | A conditional hook fails the lint (checked). |
| 11 | **Low** | Conditional `useContext` in `components/newsletter-form.tsx` (hook order could change between renders). | Read the context every render. | Lint rule now enforces it. |
| 12 | **Low** | The product importer and "save image from URL" checked the first address but followed redirects blindly; the private-address check missed 100.64/10 and octal/hex IP spellings. (Admin-only, and Workers cannot reach private networks.) | `fetchPublicUrl` re-checks every redirect (max 5); stricter `isPublicHttpUrl`. | `tests/internal-routes-security.test.ts`. |
| 13 | **Low** | Docs described MongoDB/Accelerate and the old Worker. | `CLOUDFLARE-DEPLOY.md`, `PRODUCTION-OPS.md` updated. | — |
| 14 | **Low** | Dead `\|\|` fallback after a template string (delivery-tracking route). | Removed; behaviour identical. | Lint. |

The in-memory development store's `order.updateMany` now honours `status`, `paymentStatus` and `paymentMethod`
conditions (as inventory, gift cards and drafts already did), so unit tests exercise the same claims.

## Reviewed, no change needed

Session cookies (`httpOnly`, `secure` in production, `sameSite=lax`) and revocation on password/email/role change;
API keys stored as SHA-256; nonce-based CSP with `strict-dynamic`, `object-src 'none'`, `base-uri 'self'`; HSTS,
`nosniff`, frame and referrer headers; every `/api/internal/*` route has a guard (now enforced by a test); Areeba and
payment-status webhooks verify their secrets in constant time; error responses return allow-listed messages only; no
secrets in logs.

## Tests added

- `tests/rate-limit-hardening.test.ts`, `tests/rate-limit-store-down.test.ts`: shared count across isolates, bursts,
  window reset, deny-when-unavailable vs local fallback, log lines without the key or error text.
- `tests/journey-card-payment.test.ts`: the real webhook and expiry routes: unsigned refusal, paid/failed replays,
  abandoned release, late-paid kept, unknown order (the gateway's HTTPS answer is the only stub).
- `tests/internal-routes-security.test.ts`, `tests/data-encryption.test.ts`, `tests/ci-gates.test.ts`.
- `tests/db/real-database.dbtest.ts` (`npm run test:db`, run in the PostgreSQL staging check): the concurrency and
  re-encryption proofs above.
- `scripts/e2e/critical-paths.mjs`: admin APIs refuse a signed-in customer (403) and a visitor (401); `/admin` sends
  both to sign in.

## Results (local, this branch)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit -p .` | pass |
| `npm run lint` (Oxlint) | 0 errors, 773 warnings (existing backlog) |
| `npm test` | 1676 pass, 0 fail |
| `npm run backend:audit` | pass (1 existing warning: appearance route has no audit call) |
| `npm audit --omit=dev` (what CI enforces) | 0 vulnerabilities |
| `npm audit` (incl. dev tools) | existing findings in build tooling (glob, minimatch, terser, ws); not runtime |
| `npm run build:cloudflare` | pass, bundle Latin-1 only |
| Fresh PostgreSQL: migrate, schema diff, seed | pass, migrations match the schema |
| `npm run test:db` on PostgreSQL | 9 pass, 0 fail |
| Browser e2e (`write-path.mjs` + critical paths) on the built Worker (`wrangler dev`) and PostgreSQL | 69 steps pass, 0 fail |

## Manual Cloudflare actions (owner)

1. **Delete the old scheduler Worker** if it exists: Workers & Pages › `ecommerce-pro-release-expired-reservations`
   › Settings › Delete. Until then it calls a route that now answers 410.
2. Confirm the main Worker's two Cron Triggers (`37 5 * * *`, `*/15 * * * *`) under ecommerce-pro › Settings › Triggers.
3. Optional but recommended: add the secret `DATA_ENCRYPTION_KEY` and run `reseal-secrets` (PRODUCTION-OPS.md,
   "Encryption keys"). Keep a copy of the key. `CRON_SECRET` must be set to run it.

## Secrets and variables

- New, optional: `DATA_ENCRYPTION_KEY`, `DATA_ENCRYPTION_KEY_PREVIOUS` (Worker secrets). Not set automatically.
- New, per-run only: `REHEARSAL_PROBE_TOKEN` (made and masked by `preview-load.yml`; never stored).
- `CRON_SECRET`: now only for running jobs by hand (and `reseal-secrets`).
- No existing secret was changed, and no session was invalidated.

## Remaining

- 773 lint warnings (accessibility and style) to work down; changing them touches UI, out of scope here.
- Development-only dependency advisories (build tooling); runtime dependencies are clean.
- `backend:audit` warning: `app/api/admin/appearance/route.ts` has no audit log (per-person appearance only).
