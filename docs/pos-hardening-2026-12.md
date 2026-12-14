# Till hardening and the road to a full POS (December 2026)

The round-1 till (docs/till-2026-12.md, PR #692) is live at `pos.yallahaul.com`. This document covers the hardening
brief in controlled phases, one PR each, with nothing half-built reaching the live store. Reliability, data
integrity, money and stock come before new features.

## Baseline (before Phase 1)

- main at `c32ad13` (#692). The till's sale path:
  1. `lib/pos.ts createPosSale` reserves stock and creates the order in one transaction.
  2. A **second** transaction takes the stock off the shelf. If that second step failed, the sale was still reported
     as done and the stock stayed held, with a note on the order.
- `$transaction(..., { requireTransaction: true })` (lib/prisma.ts) is a **real all-or-nothing transaction**. It never
  runs step by step: if one cannot run, `TransactionUnavailableError` ("try again") is thrown. The round-1 comment
  that said otherwise was wrong.
- The admin already has **Barcode stickers** (`app/admin/inventory/labels`, `components/barcode-labels.tsx`). Phase 6
  builds on it and does not duplicate it.

## Phase 1: findings on the live till, and what was done

| # | Finding (round 1) | Fix | Tested by |
|---|---|---|---|
| 1 | Saved cart in browser storage under one key (`pos.cart.v1`) for everyone at the till, **with the customer's name, phone and email**. The next cashier saw it. | <ul><li>Saved per cashier (`pos.cart.v2:<cashier id>`), for at most 16 hours.</li><li>Customer details and notes are **never** saved.</li><li>The old key is removed.</li><li>Signing out removes the cashier's cart, and asks first when one is open.</li></ul> | browser: 5 checks |
| 1 | A sale reference could be replayed by any cashier, and returned that sale's details. | <ul><li>A reference is bound to its cashier and till: `Order.terminalId` and the till's own name kept in its browser.</li><li>Another cashier or till gets "belongs to another till or cashier" and learns nothing.</li><li>The status lookup answers "not recorded" to them.</li></ul> | real DB, browser |
| 2 | Enter on a name search added the only result by itself. | <ul><li>Only an **exact barcode or SKU** is added straight away.</li><li>A name needs ↓ ↑ and Enter (the selection is shown).</li><li>A code that matches a draft, archived or gift-card product says so.</li></ul> | browser: 4 checks |
| 2 | Quick scans could race and be lost. A scanner did nothing when no box had focus. | <ul><li>Scans are queued and handled in order.</li><li>The same code within a scanner's 150 ms bounce counts once.</li><li>Fast keys ending in Enter while no box has focus count as a scan (USB scanners act as keyboards).</li></ul> | browser: 3 quick scans = 3; scan with no focus |
| 3 | Options that share the product's stock had their stock **added up** (2 options × 3 on the shelf showed 6). | `lib/pos-stock.ts` counts stock by pool, exactly as `reserveStock` takes it. Cart limits apply per pool. | unit: 3; real DB: concurrent options; browser |
| 3/6 | Stock was taken off the shelf in a separate step after the sale was recorded. | **One** transaction: hold stock, write order and payments, take stock off the shelf. Any failure undoes all of it. | real DB: atomic rollback; source check |
| 3 | Stock counts read before the transaction could be out of date under concurrent sales: a generic error instead of "not enough stock". | Stock is read inside the transaction. A shelf refusal becomes "Not enough stock … another sale just took it". | real DB: 3 sales for the last 2, ×3 runs |
| 4 | A cart brought back after a reload kept the old prices. There was no check before payment. | <ul><li>New `POST /api/pos/cart` prices the cart on the server.</li><li>The till checks it when the cart is restored and before payment opens, and shows each change ("$29.00 → $31.00").</li><li>A line no longer for sale, or above the shelf, blocks payment.</li></ul> | browser: restore and pay |
| 4 | The server charged whatever it computed, even if the screen showed another total. | The till sends the total it showed. A different server total is refused (`PRICE_CHANGED`) before anything is written. | real DB; browser |
| 4 | There was no discount limit. | <ul><li>Admin › Till › "Largest discount a cashier may give", 20% by default.</li><li>Enforced on the server and shown on the till.</li><li>The owner is not limited.</li></ul> | real DB; browser; admin page |
| 5 | One-character searches were ignored. There was no cancelling of slow searches. | <ul><li>One character matches names, SKUs and barcodes that **start** with it.</li><li>A 200 ms pause before searching, with earlier searches cancelled.</li><li>40 results at most.</li></ul> | browser |
| 6 | A sale whose answer was lost (connection dropped after "Complete sale") left the cashier guessing. | <ul><li>The till says it **may** have gone through and blocks charging again.</li><li>"Check whether it went through" (`GET /api/pos/sale`) shows the sale or confirms it was not recorded.</li><li>Clear and sign-out check first.</li><li>Sales that fail for non-input reasons are written to the activity log (`pos.sale_failed`).</li></ul> | browser: answer dropped after the server recorded the sale |

**Reconciliation records:** with the sale in one transaction, stock can no longer be updated apart from its order,
so there is nothing left half-done to reconcile. Failed sales are logged (`pos.sale_failed`), and a sale whose answer
was lost is found again with its reference.

### Found, not changed in this phase (online checkout)

`reserveStock` (lib/inventory.ts) compares against a stock count read **before** its transaction. Under a
concurrent fulfilment that count can be out of date by the units just shipped, so the online checkout could
over-reserve by a unit in a narrow window. The till no longer depends on it (it reads stock inside its transaction).
The online checkout path was left alone here, to be fixed with its own tests: an atomic `reserved + n <= quantity`
update.

## Plan for the next phases

| Phase | Scope | Depends on the owner |
|---|---|---|
| 2 + 5 | **Done**, see docs/pos-registers-2026-12.md: registers and shifts (open, close, float, counted vs expected), cash movements with manager PINs, **USD and LBP**: rates with history, the rate locked on each sale, per-currency drawer balances | done (one rate the owner sets; manager PINs) |
| 3 | **Done**, see docs/pos-receipts-2026-12.md: receipts on 80 mm, 58 mm and A4, reprints marked COPY (never a new sale), email, WhatsApp, the customer link and PDF, lookup, the template in Admin › Till | the accountant confirms the legal details (they are settings) |
| 4 | **Done**, see docs/pos-returns-2026-12.md: returns, exchanges and refunds at the till, built on the existing returns. Damaged items are recorded, never restocked. A manager's PIN from a set amount ($25 by default). Refunds in the shift report and drawer | the owner sets the approval amount; the written returns policy goes on the receipt |
| 6 | **Done**, see docs/pos-barcodes-2026-12.md: shop barcodes (EAN-13, in-store range) given in one step, one code per item across products and options, typing-mistake warnings, more label printer sizes | label printer model |
| 7 | **Done**, see docs/pos-reports-2026-12.md: Reports › Till: net sales, profit from costs kept with each sale, till vs online, payment methods, cashiers, registers, days, busy hours, products; Excel and CSV | — |
| 8 | **Done**, see docs/pos-retail-2026-12.md: held sales, customer accounts by phone or email, gift cards (pay, sell, refund) and store credit (pay, refund) at the till | loyalty earning rules |
| 9 | **Done**, see docs/pos-retail-2026-12.md: price changes approved by a manager's PIN, the POS in the admin's own look (tokens, brand colour, Liquid Glass, per-person light/dark), named POS, Admin › POS page spacing | — |
| 10 | **Done**, see docs/pos-final-report-2026-12.md: books test on real PostgreSQL, security guard tests, live security sweep, every walkthrough rerun, phone and tablet check, and the final report | the set-up in the report's section 9 |

## Database (Phase 1)

`prisma/migrations/20261212090000_pos_terminal`: `Order.terminalId` (optional text). Additive only.

## New and changed API (Phase 1)

| Route | What |
|---|---|
| `POST /api/pos/cart` (new) | Price and check a cart. `pos.sell`. Writes nothing. |
| `GET /api/pos/sale?ref=&terminal=` (new) | Did a sale go through? Only the cashier and till that made the reference get an answer. |
| `POST /api/pos/sale` | Now requires `terminalId` and `expectedTotal`. Enforces the discount limit. One transaction. |
| `GET /api/pos/products` | Pool-based stock. Only exact codes come back as `exact`; `unavailable` explains drafts, archived products and gift cards. One-character search. |
