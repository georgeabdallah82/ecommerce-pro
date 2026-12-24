# Weekly report: money and stock; lots at purchase order receipt (December 2026)

## "Money and stock" in the Monday report

The weekly report email (`lib/weekly-report-job.ts`) gains a section listing what the owner should act on. Each line
links to its screen. A line is red when it needs doing:

| Line | Red when | From |
|---|---|---|
| Customers late paying | anyone is past due (with what is over 90 days) | Finance › Customer accounts |
| Supplier bills past due | any bill is past its due date | Finance › Supplier bills |
| Expired stock on the shelf | an open lot has expired with stock left (units, value at cost) | Inventory › Batches & expiry |
| Expiring within 30 days | never red; shown only when there is some | Inventory › Batches & expiry |
| Over budget (Jan to this month) | an expense account spent more than budgeted so far (top 3 by overspend) | Finance › Budgets |
| Bank lines to match | a statement line is not fully matched (with the last reconciled day) | Finance › Bank reconciliation |

How the section behaves:
- A part the shop doesn't use yet is left out rather than shown as zero: no customer accounts, no supplier bills, no
  batches, no budget for the year, or no bank statement imported.
- When nothing is red, the section says "Nothing to chase this week".
- Each part is read on its own (`lib/weekly-finance-server.ts`). One that fails is logged and left out; it never
  stops the report.
- The plain-text version carries the same lines.

The numbers come from the same functions as the screens, so the email and the admin always agree.

## Lot and expiry at purchase order receipt

On a purchase order, typing a quantity under "Receive now" shows **Lot code** and **Expiry date** for that item.
Both are optional.

- A lot code given there is recorded as a batch (Inventory › Batches & expiry) for exactly what arrives now. The
  batch is recorded in the receipt's own transaction, together with the stock, the supplier's bill and the average
  cost.
- An expiry date without a lot code is refused, on the screen and by the server. So is a date that isn't a real
  date.
- "Mark fully received" takes no lot codes. Receive with quantities to record them, or add the lot afterwards on
  Batches & expiry.

## Tests

- `tests/weekly-finance.test.ts` covers:
  - the lines and their wording;
  - parts left out;
  - the over-budget summary;
  - the wiring into the job and the email;
  - the receipt's batch and date checks.
- `tests/db/weekly-finance.dbtest.ts` runs against a real PostgreSQL. It sets up an overdue invoice, an expired lot,
  an expense over budget and an unmatched bank line. It checks that all four show in red, and that the Monday email
  (handed to a stubbed email service) carries the section in HTML and plain text.
