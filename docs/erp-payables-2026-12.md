# Supplier bills and payables (ERP round 1, December 2026)

Admin > **Finance > Supplier bills** (`/admin/payables`): what the shop owes each supplier, how late it is, every
bill and payment, and a statement per supplier.

## How it works

- **Bills from purchase orders.** Receiving purchase order stock makes the supplier's bill for what arrived, at the
  order's unit costs, in the same database transaction as the stock (`billForReceipt`, called from
  `app/api/admin/purchase-orders/[id]`). A delivery received in two parts makes two bills. The order's number is the
  bill's reference. Off switch: Supplier bills > Terms > "Make the supplier's bill when purchase order stock arrives".
- **Bills by hand** for anything else (transport, services, goods bought on the spot), with lines.
- **Payment terms**: days after the bill date, a usual number (30) and one per supplier. New bills take their due
  date from them; saved bills keep theirs.
- **Payments** may name a bill. One that doesn't, and whatever is left after the named bill, pays the supplier's
  oldest bills first. More than is owed is refused unless "Paying ahead" is ticked (a deposit); that becomes credit
  the next bills use.
- **Paid, owed, overdue and aging** (not due, 1-30, 31-60, 61-90, 90+ days late) are worked out from the bills and
  payments every time (`lib/payables.ts`), never stored, so they cannot drift.
- **Statement** per supplier and currency: owed at the start, each bill and payment with the running balance, owed at
  the end. Prints; downloads as CSV (cells that a spreadsheet would run as a formula are quoted).
- Suppliers are matched by name the same way as products and purchase orders (capitals and spaces don't matter).

## Hardening

- **Permissions**: `payables.view` and `payables.manage` (Users & roles > "Supplier bills & payments"). Owner and admin
  have both; a manager sees but cannot enter, pay or void; support and editor see nothing.
- **Voiding** needs a reason and the password or a 2-step code from the last few minutes. Nothing is deleted: a voided
  bill or payment stays on the statement, struck through, with its reason.
- **One supplier at a time**: every write locks the supplier (a PostgreSQL advisory lock) for its transaction, so two
  people paying the same bill at once cannot both pay it; the second sees it already paid and is refused.
- **Retries**: the screens send a `clientRef`; a double tap or a dropped connection saves one bill or payment, not two.
- **Numbers** BILL-00001 and PAY-00001 come from a counter inside the transaction: no gaps from races, no repeats.
- **Activity log** entries are written inside the same transaction as the bill or payment, not in the background.
- **The database refuses**, whatever the code does (migration `20261224132048_erp_payables`): deleting a bill, line or
  payment; changing a bill's or payment's amount, supplier, date, number or method; changing anything after it was
  voided; a void without a reason; amounts of 0 or less; a line whose total is not quantity x price.
- Dates cannot be in the future; amounts are whole cents up to 10,000,000; at most 200 lines a bill.

## Checked

- `tests/payables.test.ts` (17): allocation, credit, voids, aging, terms, statement, receipt lines, permissions, the
  void re-authentication and the database triggers being in the migration.
- `tests/db/payables.dbtest.ts` (14, real PostgreSQL): numbering and terms; a retried bill and payment saved once;
  five bills at once get five numbers; plain refusals of bad input; overpaying refused unless paying ahead; two people
  paying the whole balance at the same moment (one recorded, one refused); voiding and its credit; the database
  refusing deletes and rewrites by raw SQL; the receipt bill, and no bill when the receipt fails.
- Browser walkthrough under the real Worker (19 checks): a purchase order received in two parts makes two bills; the
  supplier's balance; overpaying refused in the dialog; a part payment; a bill by hand; voiding asks to confirm it is
  you; the statement and its CSV; a phone with no sideways scroll; a manager sees but cannot pay (the server refuses
  too); signed out and cross-site requests refused; no page errors.

## Not yet

- The Android staff app does not show supplier bills yet (with the other app updates, task 39).
- Bills in a currency other than the purchase order's or the store's are not converted: each currency has its own
  balance.
