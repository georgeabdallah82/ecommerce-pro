# Sales by customer (December 2026)

Reports > **Customers**: who buys, how much and how often over the dates chosen at the top of Reports
(the same date picker as Overview, Profit and POS).

## What it shows

- **Customers who bought**, split into new and returning. New means their first sale ever (any date)
  falls in the chosen dates.
- **Sales**: orders plus invoices. Orders count after refunds, as Reports > Overview counts them.
  Cancelled and fully refunded orders are no sale. Invoices count unless voided, less credit notes
  issued in the dates. Both include tax.
- **From new customers**: what first-time customers spent.
- **Top 10 customers**: their share of all sales, which shows how much the shop leans on a few buyers.
  Walk-in till sales are left out of this.
- **One row per customer**: orders (with the average order), shop sales, invoiced, total, share, the day
  they last bought, and what they owe now (open receivables, linking to their statement). Biggest
  first, or sorted by most purchases or most recent. "Find a customer" searches by name or email.
  50 rows are shown; "Show all" shows the rest.
- **Download CSV**: every row (after the search), for a spreadsheet.

## Who is one customer

- A signed-in customer is one row: their account. The name links to Customers.
- A guest checkout is one row per email, whatever the capital letters.
- Till sales with no customer chosen are one row, "Walk-in sales (no customer)". It is not counted
  as a customer and is never "new".

Only the store's currency is added up. A sale in another currency is counted and noted under the cards.

## Rules

- Needs `reports.view`, like the other reports. It only reads data, and only when the tab is opened.
- Like Overview, it refuses rather than cuts: more than 20,000 orders or invoices in the dates asks
  for fewer days.

## Code

- `lib/customer-sales.ts`: the adding up (pure). `lib/customer-sales-server.ts`: the reads.
- `app/api/admin/reports/customers/route.ts`, `components/customer-sales-report.tsx`, and the tab
  in `components/analytics-admin.tsx`.
- Tests: `tests/customer-sales.test.ts`, `tests/db/customer-sales.dbtest.ts`.
