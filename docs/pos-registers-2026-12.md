# Till phases 2 and 5: registers, shifts, cash and Lebanese pounds (December 2026)

Part of docs/pos-hardening-2026-12.md. Built on Phase 1, where each sale is one all-or-nothing transaction.

## The owner's decisions

- **Exchange rate:** one rate the owner sets, like the market rate in Lebanon. Kept with its history.
- **Approvals:** a manager approves with their own PIN.
- **Receipts:** to be confirmed with the accountant (Phase 3).

## A day at the till

1. **Open a register.**
   - Choose the drawer (Admin › Till › Registers lists them).
   - Count the float in dollars and in pounds.
   - One open shift per register and per cashier. Each sale belongs to the cashier's open shift on that till.
2. **Sell.**
   - Payments: cash in dollars, cash in pounds, card, bank transfer, or a mix of up to three.
   - The till shows the total in pounds, and change is given in dollars or pounds, as the cashier chooses.
   - The rate shown is the rate recorded on the sale (`Order.lbpRate`). If the owner changes it while a payment is open, the sale is refused (`RATE_CHANGED`) and the till reloads the new rate.
3. **Cash in and out.**
   - Types: cash in, cash out, petty cash, deposit to the bank, owner withdrawal, adjustment.
   - Each records the amount, currency, reason, cashier and time.
   - Money going out, and adjustments, need a manager's PIN. Nothing can take out more than the drawer should hold.
4. **Suspend** while stepping away: no sale until resumed.
5. **Close.**
   - The cashier counts dollars and pounds **blind**: what was expected is shown only after the count.
   - Expected = float + cash taken − change given + cash in − cash out, **per currency**.
   - A difference above the tolerance (Admin › Till, $1 by default, pounds counted at the rate in force) needs a manager's PIN.
   - The **shift report** shows:
     - cashier, times and rate;
     - transactions, total and average sale, and discounts;
     - sales by method (cash USD, cash LBP with the pounds taken, card, transfer);
     - refunds (Phase 4);
     - each cash movement with who approved it;
     - the drawer table (float, cash sales, in/out, expected, counted, difference in each currency);
     - the overall over/short.
   - The report prints on its own, and is in Admin › Till › Recent shifts.

A closed or suspended register takes no sale. A sale locks its shift row inside its transaction, so a close that starts
during a sale waits for it and counts it. A sale that slips in between the count and the close makes the close ask for
a recount (`COUNT_AGAIN`).

## Money rules (lib/pos-math.ts, the same on the till and the server)

- Dollars are stored in cents and pounds in whole pounds. Currencies are never added without the rate, and the rate
  is stored with what used it: each sale, the shift's opening, and the close.
- Pounds paid are credited **down** to the cent. A total asked in pounds is rounded **up** to the note step. Change
  in pounds is rounded **down** to the note step (1,000 LBP by default, Admin › Till). Up to half a note step short is
  accepted, as a cashier would.
- What each method paid adds up to the total exactly (stored in `tendersJson.tenders`). What the drawer took in and
  gave back in each currency is stored apart (`tendersJson.drawer`).
- A new rate never changes a past sale, count or report.

## Manager PINs (lib/pos-approval.ts)

- A manager sets their own PIN in Admin › Till, confirmed with their account password: 4 to 8 digits, not all one
  digit, not a simple run. Stored hashed with scrypt, like passwords.
- At the till a manager picks their name and types the PIN. Five wrong tries lock that manager's PIN for 15 minutes.
- What needs approval:
  - cash out, petty cash, deposits, withdrawals and adjustments;
  - a close above the tolerance;
  - a discount above the cashier limit.
- Staff who may approve don't need someone else's PIN for their own actions. Who approved is stored with the movement,
  the close, and the order's history ("Discount approved by Maya").

## Permissions

| Permission | Who has it by default |
|---|---|
| `pos.approve`: approve at the till with a PIN | owner, admins, managers |
| `pos.rates`: set the LBP exchange rate | **owner only**; a custom role can be given it |

## Database (`prisma/migrations/20261212120000_pos_registers`, additive only)

- **New tables:** `PosRegister`, `PosShift`, `PosCashMovement`, `PosExchangeRate` (history), `PosManagerPin`.
- **New order columns:** `Order.posShiftId` and `Order.lbpRate` (optional), and an index on `posShiftId`.
- **One open shift per register and per cashier:** enforced by unique, nullable keys (`registerOpenKey`,
  `cashierOpenKey`) that are cleared on close. A partial index would break the schema-drift check in CI.

## API

| Route | Who | What |
|---|---|---|
| `GET /api/pos/session?terminal=` | till | cashier's shift, registers, rate, note step, approvers |
| `POST /api/pos/shift` | till | `open`, `suspend`, `resume`, `close` (blind; approval above tolerance) |
| `POST /api/pos/shift/movement` | till | cash in/out (approval for money out) |
| `GET /api/pos/shift/report?id=` | own shift, or reports / approvers | shift report |
| `POST /api/pos/sale`, `POST /api/pos/cart` | till | now take `rate`, `changeCurrency`, `approval` |
| `GET/POST/PATCH /api/admin/pos/registers` | settings.view / owner | registers (retire, never delete) |
| `GET/POST /api/admin/pos/rates` | settings.view / `pos.rates` | rate and history |
| `POST /api/admin/pos/pin` | `pos.approve` | set your own PIN |
| `GET /api/admin/pos/shifts` | reports / approvers | recent shifts |

## Tested

- **Unit tests:** `tests/pos-registers.test.ts`, 15 tests:
  - the owner's $10 + 900,000 LBP example;
  - rounding;
  - change in either currency;
  - the half-step tolerance;
  - permissions;
  - source checks.
- **Real PostgreSQL:** `tests/db/pos-registers.dbtest.ts`, 9 tests, 3 runs in a row:
  - no sale without a register;
  - one shift per register and per cashier;
  - another till refused;
  - the example sale with the rate locked;
  - a rate change refused and past sales unchanged;
  - PIN set, hashed, wrong tries and lockout;
  - cash out above the drawer refused, and approved cash out recorded;
  - suspend and resume;
  - close per currency, with approval asked and refused, then approved, and a sale after the close refused;
  - a sale racing a close.
- **Browser, on the built Worker:** 34 checks:
  - open the register;
  - the header rate;
  - the total in pounds;
  - $10 + 900,000 LBP;
  - 2,000,000 LBP with 199,000 LBP change;
  - a mid-sale rate change;
  - petty cash with a wrong then right PIN;
  - suspend and resume;
  - a blind close $3 short with approval, and the report;
  - a senior cashier's 30% discount approved by PIN, continuing straight to payment;
  - the owner setting a rate with past sales unchanged;
  - the admin report;
  - axe on every new screen.
- **Printing:** only the report.

## Depends on the owner

- Add the registers (Admin › Till › Registers) and set the first rate before the shop opens.
- Each manager sets their PIN in Admin › Till.
