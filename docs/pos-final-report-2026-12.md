# Yalla Haul POS: final report (December 2026, Phase 10)

The point-of-sale at pos.yallahaul.com, built across 10 phases on the existing store. This report closes the work.
Each item says how far it got, using four labels:

- **Done and tested**: built, and tested by automated tests and/or a browser walkthrough on the built Worker.
- **Done, not tested end to end**: built, but only part of it could be tested here (usually because it needs hardware
  or an outside service).
- **Partly done**: some of it is built; what is missing is listed.
- **Not done**: not built.

## 1. Summary

The POS sells from the shop's own catalogue and stock. Every sale, return and cash movement is one all-or-nothing
database transaction. Prices, discounts, refunds and change are worked out on the server only. Cash is tracked in
dollars and pounds, at a rate the owner sets. Each sale keeps the rate it used.

Around the sale screen are:

- registers and shifts;
- receipts (80 mm, 58 mm, A4, email, WhatsApp, a link the customer can open, PDF);
- returns and exchanges, with a manager's PIN above a set amount;
- shop barcodes and labels;
- reports;
- held sales, customer accounts, gift cards and store credit;
- price changes approved by a manager;
- the admin's own look, with light and dark mode for each person.

Phase 10 tested all of it together:

- a long, randomised database run that checks the books after every step;
- guard tests that make every POS route keep its security rules;
- a live security sweep;
- every walkthrough from Phases 1–9 rerun on one build;
- a check on phone and tablet screens.

That found four problems, now fixed: two response headers, two layout bugs, and one keyboard problem (section 2).

The online shop was checked again from a fresh database: checkout and accessibility both pass. Nothing was removed
from the storefront, checkout, admin, orders, inventory, accounts or sign-in.

**Production readiness:** ready to use in the shop once the owner has done the set-up in section 9. Section 8 lists
what is still open. None of it blocks selling at the counter.

## 2. Audit findings and fixes

### Phase 1 (audit of the first till). Done and tested; details in docs/pos-hardening-2026-12.md

- Two tills on one browser could share a cart. Now each till has its own.
- Search and scan were fixed.
- The stock count could be wrong when options share stock. Fixed.
- A price that changed in the middle of a sale is caught before payment.
- Search is faster.
- A sale is now one transaction. A retried request cannot make a second sale, because each sale carries a
  single-use reference tied to that cart.

### Phase 10 (this phase). All done and tested

| Found | Fix |
|---|---|
| `/api/pos/receipt/send` and `/api/admin/pos/pin` could let a browser or proxy cache a response (no `Cache-Control: no-store`) | Every answer from both, errors included, is now `no-store`. A guard test now keeps this true for every POS route |
| Open-register and close-shift forms: the "Pounds" box stuck out past the card, because the grid columns could not shrink below the box's width in the admin font | Columns are now `minmax(0, 1fr)` and boxes fill their column |
| On a phone, the POS top bar was wider than the screen: Receipts, Returns and Drawer covered the logo, and **dark mode and Sign out were off screen** | Under 860 px the bar wraps to a second row. Checked on iPhone 13, Pixel 7 and iPad Mini: nothing sticks out |
| After a sale, pressing Enter (the cashier's "next sale" key) opened the **receipt** instead, because focus landed on the first button | Focus starts on **New sale**. The receipt is still one click or Tab away |

### Found, not fixed (also in section 8)

- **Online checkout:** `reserveStock` read the stock count before its transaction, so under heavy load it could
  over-reserve by one unit (Phase 1 finding). **Fixed on 17 December 2026** (f79a0d14): stock is read inside the
  transaction and taken by one atomic statement; proved by `tests/db/inventory-concurrency.dbtest.ts` (25 shoppers for
  5 units, a product read before the stock changed).
- **Admin returns:** `alreadyReturnedQuantities` counted an admin return twice when the items went back into stock, so
  a second admin return of the rest of that order line was refused. **Fixed on 23 December 2026**: each unit is counted
  once (the larger of the return records and the restock movements for each line); reproduced, then proved fixed, by
  `tests/db/admin-returns.dbtest.ts`. Till returns were never affected.

## 3. Features

| Area | What | Status |
|---|---|---|
| Selling | Scan, search, keyboard picking, cart per till, options that share stock, drafts refused, discounts up to a limit (manager PIN above it), cash USD / cash LBP / card / bank transfer / split payments, change in either currency | Done and tested |
| Registers and shifts | Open with a float, close with a count: expected vs counted in USD and LBP, the difference, tolerance. Cash in and out with reasons, manager PIN for money out. Shift report | Done and tested |
| Exchange rate | One rate set by the owner, with history; each sale keeps the rate it used | Done and tested |
| Receipts | 80 mm, 58 mm and A4. Reprints are marked COPY. Email, WhatsApp, a customer link that works without signing in, PDF. Lookup by number. Template in Admin › POS | Done and tested. Printing on a real thermal printer is **done, not tested end to end** (no printer here) |
| Returns and exchanges | By receipt or phone. Sellable items go back on the shelf; damaged ones are recorded, never restocked. Refunds are spread across the sale's discount. Refund by cash $/LBP, card, transfer, store credit or gift card. Manager PIN above $25 (the owner can change it). Exchange credit is used against a new sale | Done and tested |
| Barcodes and labels | EAN-13 shop barcodes given in one step, one code per item, warnings for typing mistakes, label sizes | Done and tested. Label printer **done, not tested end to end** |
| Shop stock (added after Phase 10) | Admin › POS › Setup › Shop stock: the POS sells only one location's stock, the website never does; or shared, as before. See docs/pos-shop-stock-2026-12.md | Done and tested |
| Reports | Reports › POS: net sales, gross profit from the cost kept with each sale, POS vs online, payment methods, cashiers, registers, days, busy hours, products. Excel and CSV | Done and tested (DB tests). The Phase 7 browser walkthrough checks figures from the Phase 7 sample data, which a fresh database does not have; see section 7 |
| Retail | Held sales (10 per cashier, kept on that till). Customer lookup by full phone or email, shown masked. Gift cards: pay, sell, refund. Store credit: pay, refund | Done and tested |
| Price changes | Lower a line's price with a reason; manager PIN; recorded on the sale | Done and tested |
| Look and dark mode | The admin's design tokens, brand colour and Liquid Glass. Light and dark saved for each person. Readable on phone and tablet | Done and tested (axe in light and dark) |
| Named POS | "Till" renamed "POS" everywhere a person reads it (code names unchanged) | Done and tested |
| Shifts and "My sales" (added after Phase 10) | A **Shift** button with the register and start time. **My sales**: the cashier's own totals and every sale, return and cash movement for this shift or today, with receipts. **End shift** counts the drawer blind. See docs/pos-day-report-2026-12.md | Done and tested |
| POS day report (added after Phase 10) | Admin › POS › Day report: one day in full. Shifts and drawers, cashiers, registers, hours, every sale, return and cash movement, every manager approval, rate changes, products, the day in order. Print and Excel | Done and tested |
| A manager ends a shift a cashier left open | Admin › POS › Open now: count the drawer, give a reason, the register is free again. The cashier is told; it shows in the report and the day report. See docs/pos-manager-close-2026-12.md | Done and tested |
| Admin › POS menu and lists | One POS menu (Definitions, Transactions, Reports); closed invoices, closed returns, payments and manager activity over any dates, with filters and Excel. See docs/pos-hub-2026-12.md | Done and tested |
| On-account sales (buy now, pay later) | Credit limit per customer, sell on account at the POS (manager PIN above the limit), take payments (cash counts in the drawer), returns back on the account, statement, aging, On-account customers list. See docs/pos-on-account-2026-12.md | Done and tested |
| Discount codes and loyalty coins at the POS | The online discount codes with the same rules; coins earned at the owner's rate (off by default), spent at the POS, given back and taken back on returns; coins never paid out as cash. See docs/pos-coupons-loyalty-2026-12.md | Done and tested |
| Offline sales (round 5, after Phase 10) | Cash sales kept on the till while the internet is down, a pending receipt, sent by themselves when it is back; recorded at the time made, anything changed since flagged for a manager. See docs/pos-offline-2026-12.md | Done and tested. Card, customer accounts, codes, gift cards and exchanges still need the connection |
| Loyalty coins | Earned at the POS at the owner's rate (off until set); not yet earned on online orders | **Partly done**: online earning is a separate change |

## 4. Database changes

All migrations only add things. No data was deleted, rewritten or renamed.

| Migration | Adds |
|---|---|
| `20261211170000_pos_till` | `Order.channel`, `cashierId`, `tendersJson`, `clientRef` (unique) + index on channel and date |
| `20261212090000_pos_terminal` | `Order.terminalId` |
| `20261212120000_pos_registers` | Tables `PosRegister`, `PosShift`, `PosCashMovement`, `PosExchangeRate`, `PosManagerPin`; `Order.lbpRate`, `Order.posShiftId` |
| `20261212150000_pos_returns` | `ReturnRequest.posShiftId`, `cashierId`, `approvedById`, `refundJson`, `exchangeOrderId`, `clientRef` (unique) |
| `20261212180000_order_item_cost` | `OrderItem.unitCost` (cost kept with each sale for profit) |

Phases 6, 8, 9 and 10 needed no migration. They use existing tables: GiftCard, WalletTransaction, Setting, Product
barcodes. Payment types were mapped onto the existing ones: gift card and store credit are recorded as WALLET, and
cash in pounds as CASH. The full amounts are kept in `tendersJson`.

## 5. API routes

POS (pos.yallahaul.com). All need the **pos.sell** permission:

| Route | Does |
|---|---|
| `GET /api/pos/session` | Who is signed in, the open shift, the rate, settings |
| `GET /api/pos/products` | Search and scan (never shows cost) |
| `POST /api/pos/cart` | Server price check of the cart |
| `POST /api/pos/sale` | Complete a sale (one transaction, single-use reference) |
| `POST/PATCH /api/pos/shift`, `POST /api/pos/shift/movement`, `GET /api/pos/shift/report` | Open and close a shift, cash in and out, shift report |
| `GET/POST /api/pos/receipt`, `POST /api/pos/receipt/send` | Receipt lookup and reprint; send by email (rate-limited) |
| `GET/POST /api/pos/returns` | Find a sale to return; make the return |
| `GET /api/pos/shift/activity` | "My sales": the cashier's own shift or day (no drawer total, customers masked) |
| `GET /api/pos/customers`, `GET /api/pos/gift-cards` | Customer lookup by full phone or email, masked; gift card balance. Both rate-limited and refused if the limit check fails |

Admin (admin.yallahaul.com):

| Route | Does | Permission |
|---|---|---|
| `/api/admin/pos/registers` | Registers | settings.view to see, settings.manage to change |
| `/api/admin/pos/rates` | Exchange rate | settings.view or pos.rates to see, **pos.rates** to set |
| `/api/admin/pos/pin` | A manager sets their PIN | **pos.approve** |
| `/api/admin/pos/shifts` | Shifts list and reports; `POST` ends a shift a cashier left open | reports.view or pos.approve to see; **pos.approve** to end one |
| `/api/admin/reports/till` | Reports › POS, Excel and CSV | reports.view |
| `/api/admin/reports/pos-day` | The POS day report | reports.view |
| `/api/admin/pos/history` | Closed invoices, returns, payments, manager activity (any dates, up to 92 days) | reports.view |

## 6. Security

- **Permissions:**
  - **pos.sell** to use the POS;
  - **pos.discount** to give discounts and change prices;
  - **pos.approve** to approve with a PIN;
  - **pos.rates** to set the rate.

  A guard test fails if any POS route is added without a permission check.
- **Money decided by the server:** totals, discounts, price changes, refunds and change are worked out on the server,
  not taken from the browser. Negative quantities and prices are refused. The discount limit and price changes are
  enforced on the server as well as on screen.
- **Transactions:** every sale, return, shift change and gift card or credit payment runs in one database
  transaction. If a transaction cannot be had, the request fails loudly, never half-done. Gift card and credit
  balances cannot go below zero, even with two tills at once.
- **Manager PINs:** 4 to 8 digits, stored hashed like passwords (scrypt), and every approval is checked on the
  server. Five wrong tries lock that manager's PIN for 15 minutes.
- **Customer privacy:**
  - a cashier finds a customer only by the full phone or email, and sees a masked name and phone;
  - only customer accounts are returned, never staff;
  - cost prices are never sent to the POS.
- **Requests:**
  - cross-site requests that carry a session are refused;
  - every POS answer is `no-store`;
  - lookups (customers, gift cards, receipt email) are rate-limited, and refused if the limit check itself fails.
- **Live sweep in Phase 10: 81 of 81 passed.**
  - Signed out: 401 everywhere.
  - Staff without POS permission: 403.
  - A cashier calling admin routes: 403, and nothing changed.
  - Cross-site POST: 403.
  - `no-store` everywhere.
  - Discount and price-change limits enforced by the server.
  - Gift card guessing blocked (429) after 60 tries.

## 7. Tests and their results

All run on the Phase 10 branch, on the final code.

| What | Result |
|---|---|
| Unit tests (`npm test`) | **1793 passed, 0 failed** (includes the new `tests/pos-security.test.ts`, 8 tests) |
| Database tests on real PostgreSQL (`npm run test:db`) | **58 passed, 0 failed** (includes the new `tests/db/pos-invariants.dbtest.ts`) |
| TypeScript, Oxlint, backend audit | Pass (lint: 2 warnings, no errors) |
| Cloudflare build | Pass, "Latin-1 only" |
| Online checkout from a fresh database (`scripts/e2e/write-path.mjs`) | All passed |
| Storefront accessibility (`scripts/e2e/accessibility.mjs`) | All passed |
| POS security sweep (live Worker) | 81 / 81 |

**The books test** (`tests/db/pos-invariants.dbtest.ts`) does 120 random steps (the seed is fixed, so a failure can
be repeated) and checks the books after every step. In the logged run:

- 52 sales: cash, card, split, gift card, store credit;
- 36 returns, 13 of them damaged, refunded every way;
- 19 cash movements;
- 11 sales the server correctly refused.

The checks after each step:

- stock is right;
- the drawer's expected dollars and pounds are right;
- store credit and gift card balances are right;
- refunds are never more than the sale;
- returns are never more than what was bought.

A repeated request changes nothing, and closing the shift gives a difference of 0.

To prove the test catches real bugs, I broke the drawer formula on purpose. The test failed at step 5, and the code
was then put back.

**Browser walkthroughs on the built Worker,** every phase rerun on this build:

| Walkthrough | Checks |
|---|---|
| Phase 1: selling, stock, drafts, discounts, saved carts | 31 / 31 |
| Phases 2+5: registers, USD/LBP, rate changes, shift close, admin report | 34 / 34 |
| Phase 3: receipts, reprint, send, customer link | 36 / 36 |
| Phase 4: returns, exchanges, approvals | 32 / 32 |
| Phase 6: barcodes and labels | 10 / 10 |
| Phase 8: held sales, customers, gift cards, store credit | 18 / 18 |
| Phase 9: price changes, dark mode (axe in light and dark) | 20 / 20 |
| Admin POS settings | 2 / 2 |
| Phase 7: Reports › POS | 4 / 16: the page, the methods, the online row, axe and "no page errors" pass. The 12 figure checks expect the exact Phase 7 sample sales, which the fresh database used here does not have. The report's sums are covered by `tests/db/pos-report.dbtest.ts` |
| Phone and tablet (iPhone 13, Pixel 7, iPad Mini): open register, sell, pay | Nothing wider than the screen after the fix |

In the walkthroughs, only the test scripts were updated: the new "POS" names and labels, and the later rules (an
over-limit discount now asks for a manager's PIN instead of being blocked). No app behaviour was changed to make a
test pass.

## 8. Known bugs and open items

| Item | Effect | Status |
|---|---|---|
| `reserveStock` stale read (online checkout) | Under heavy load, could over-reserve by one unit | Fixed 17 Dec 2026 (f79a0d14), tests/db/inventory-concurrency.dbtest.ts |
| `alreadyReturnedQuantities` (admin returns) | A second admin return of the rest of a line was refused | Fixed 23 Dec 2026, tests/db/admin-returns.dbtest.ts |
| Offline sales | Cash only offline; the till's page must already be open when the internet drops | Done for cash (docs/pos-offline-2026-12.md) |
| Loyalty earning | Coins are not earned at the POS | Not done: owner's decision |
| Returns without a receipt; one refund method per return | By design (a split refund = two returns) | Known limit |
| Two lint warnings in the POS (`<img>` for the logo, `autoFocus` on the price box) | None for users | Kept on purpose |

## 9. Depends on hardware or the owner's set-up

- **Before opening:**
  - add the registers (Admin › POS › Registers);
  - set the first exchange rate;
  - give each cashier the Cashier role (pos.sell);
  - each manager sets a PIN in Admin › POS.
- **Receipts:** the accountant confirms the legal details (VAT/MOF number, wording). These are settings in Admin ›
  POS › Receipt.
- **Printers:**
  - receipts and labels print through the browser's print window;
  - set the thermal printer's paper to the chosen size, at 100%;
  - test once on the real printer before opening.
- **Barcode scanner:** any USB or Bluetooth scanner that types the code and presses Enter.
- **Barcodes for other shops:** shop barcodes work only in this shop. Products sold to other shops need GS1 barcodes
  from GS1 Lebanon.
- **Returns:** the owner sets the amount that needs a manager ($25 by default), and the written returns policy that
  goes on the receipt.
- **Costs:** profit reports need product costs filled in. Sales made before a cost was set show no cost.

## 10. Deployment

1. Merge the Phase 10 pull request into `main`. The "Deploy to Cloudflare Workers" job builds and deploys. It runs
   `prisma migrate deploy` (Phase 10 has no new migration).
2. Check https://yallahaul.com/api/health answers 200, and that pos.yallahaul.com sends a signed-out visitor to sign
   in.
3. Do the set-up in section 9, then a test sale and a refund of it with a real drawer before the first customer.

No Cloudflare secret was changed or needs changing. Maintenance mode is not affected: the storefront still answers
503 to visitors, and the APIs and signed-in staff go through.
