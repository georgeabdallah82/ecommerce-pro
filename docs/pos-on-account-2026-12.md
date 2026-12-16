# On-account sales: buy now, pay later (December 2026)

Step 2 of the ERP comparison (docs/pos-hub-2026-12.md). Some customers (a builder, a regular, a business) take goods
now and pay later. Each one has a **credit limit** the owner sets, and an **account** that records what they owe:
every sale on account, payment, return and correction. The balance is always the sum of those entries, never a number
typed in, so it can't drift from them.

## Owner's decisions (defaults chosen; all can be changed)

- **Paying later is off for everyone** until someone with **customers.manage** switches it on for a customer by
  giving them a limit. A limit of 0 switches it off again; what is owed stays.
- **Above the limit, only with a manager's PIN** (pos.approve), the same as a discount above the limit. One approval
  covers a discount, changed prices and the account on the same sale.
- **Returns of a sale paid on account go back on the account.** What was not paid is never given back as cash. On a
  sale paid partly in cash, the cash part can come back as cash.
- **A payment can't be more than what is owed.** There is no prepaying through the account; store credit already does
  that.

## At the POS

- **Selling on account:**
  - find the customer (phone or email, as before). Their card shows "pays later: owes $X of $Y";
  - **Charge**, then **On account**. The panel shows what they owe now and after this sale, and warns when that goes
    above the limit;
  - above the limit, **Complete sale** asks for a manager's PIN. The box says why: "This brings what the customer
    owes to $120.00, above their limit of $100.00";
  - it can be split: part cash or card, part on account.
- **Taking a payment:** **Shift › Take an account payment**:
  - find the customer, then see what they owe;
  - choose Cash USD, Cash LBP (at today's rate), Card or Transfer;
  - enter the amount, or press **All of it**;
  - the confirmation can be printed for the customer;
  - cash goes into this register's drawer, so the end-of-shift count includes it;
  - pressing it twice records one payment.
- **Returns:** for a sale paid on account, **On account** is chosen and the value comes off what they owe.
- **My sales and the end-of-shift report** show account payments taken, and sales put on account. The drawer table
  has an "Account payments (cash)" line.

## In the admin

- **Customers › a customer › Pays later (account)**:
  - what they owe, the limit, what is left, and how old the debt is (up to 30, 31–60, 61–90, over 90 days);
  - the latest entries, and a **Full statement**: every entry with the balance after it, printable or saved as PDF
    for the customer;
  - with customers.manage:
    - **Switch on / Change limit** (with a note);
    - **Record a payment** for money received outside the POS (bank transfer, card, cash at the office). It never
      goes into a register's drawer;
    - **Correct** the balance, plus or minus, with a required reason.
  - Every change is in the activity log.
- **Admin › POS › On-account customers:**
  - everyone with an account or a balance: what they owe, their limit, what is left, the debt by age, and their last
    payment;
  - totals of what is owed to the shop, and how much is over 60 days old.
- **Payments list:**
  - account payments show as their own lines;
  - sales put on account show as "On account", and are kept out of money taken: they are not money yet.
- **Day report:** account payments are in the totals and the timeline.

## How old a debt is

Payments and returns pay off the oldest sales on account first. What is left of each sale counts from its date.

## Database (`prisma/migrations/20261216120000_pos_on_account`, additive only)

Two new tables. No existing table or row is changed.

- `CustomerAccount`: userId (one per customer), creditLimit (cents, 0 = off), note, who set it.
- `CustomerAccountEntry`:
  - type: CHARGE, PAYMENT, REFUND or ADJUSTMENT;
  - amount: + the customer owes more, − less;
  - the sale or return it belongs to;
  - method, pounds and rate for a payment;
  - the shift whose drawer took the cash;
  - who did it and who approved it;
  - a note;
  - a unique reference, so a repeated request is one entry.

A sale on account is a normal, closed POS sale (status DELIVERED, paid). The debt lives on the account, not on the
order, so the online "unpaid order" handling never touches it. Its tender is `ON_ACCOUNT`. The order's payment type is
WALLET, the same as gift cards and store credit, and the payment record's provider is `pos_account`.

## Safety

- **One transaction:** every write to an account runs in the same transaction as its sale, return or payment, and
  locks the customer's row first. Two tills charging the same account at once go one after the other, each seeing the
  balance the other left, so the limit can't be beaten by timing. A DB test checks this.
- **Permissions:**
  - a cashier (pos.sell) can sell on account within the limit, take payments and see the customer's short name and
    amounts, never their email or phone;
  - only customers.manage changes a limit, records an admin payment or corrects an account;
  - customers.view or reports.view sees the lists.

## Code

| File | What |
|---|---|
| `lib/pos-accounts.ts` | Balance, summary, charge, credit, payments, limit, corrections, statement, aging, list |
| `lib/pos.ts`, `lib/pos-math.ts` | The `ON_ACCOUNT` tender; the charge in the sale's transaction; approval above the limit |
| `lib/pos-returns.ts`, `lib/pos-returns-shared.ts` | Refunds of on-account sales go back on the account |
| `lib/pos-shift.ts`, `components/pos-register.tsx` | Account cash in the drawer; the end-of-shift report |
| `lib/pos-activity.ts`, `lib/pos-history.ts` | Day report, My sales and the Payments list |
| `app/api/pos/account-payment` | Take a payment at the POS (pos.sell) |
| `app/api/pos/customers` | The customer lookup also returns the account summary |
| `app/api/admin/customers/[id]/account` | GET the statement (customers.view); POST limit, payment or correction (customers.manage) |
| `app/api/admin/pos/accounts` | Everyone who pays later (customers.view or reports.view) |
| `components/pos-account-payment.tsx` | The POS's account payment screen |
| `components/admin-customer-account.tsx`, `app/admin/customers/[id]/statement` | The customer page card and the statement |
| `app/admin/pos/accounts` | The On-account customers page |

## Tests

- `tests/db/pos-on-account.dbtest.ts` (real PostgreSQL, 11 tests; run 6 times in a row, all passed):
  - refused until switched on, and never on a walk-in sale;
  - within the limit, the account is charged and the drawer is unchanged;
  - above the limit, a wrong PIN is refused, and the right one works and is recorded;
  - split cash and on account;
  - returns go back on the account, with no cash for what was unpaid;
  - payments at the POS go into the drawer; more than owed is refused; a repeat is one payment; another cashier
    can't replay it;
  - payments in pounds at the rate;
  - an admin bank transfer goes into no drawer, and a correction needs a reason;
  - two tills at once: the limit holds;
  - the statement adds up, and the list and aging are right;
  - the shift closes exactly with account cash;
  - the Payments list keeps on-account sales out of money taken.
- `tests/pos-security.test.ts`:
  - the rules above, permissions on every new route, and audit entries;
  - every account write locks the customer and runs in one transaction.
- Browser walkthrough on the built Worker (26 checks), with axe on every new screen:
  1. switch on a $100 limit in the admin;
  2. sell $20 on account at the POS;
  3. sell $100 more: the PIN is asked for with the reason, a wrong PIN is refused, the right one works;
  4. take a $50 cash payment: more than owed is refused on screen, and the confirmation is shown;
  5. return the first sale, which goes back on the account;
  6. end the shift with the drawer exact;
  7. the On-account customers list and the statement;
  8. a bank transfer recorded in the admin;
  9. a correction needs a reason;
  10. the Payments list;
  11. a cashier gets 403 changing an account.
- Every earlier walkthrough, the security sweep, and checkout and accessibility on a fresh database pass.
