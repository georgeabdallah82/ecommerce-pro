# Till reports (December 2026, Phase 7)

**Reports › Till** (next to Overview, Discounts and Profit), with the same date choices as the other tabs. Read only;
needs "View reports".

## What it shows

| Section | What |
|---|---|
| Net sales and gross profit | The two headline figures, with the number of sales, the average sale and the margin |
| Sales | Gross sales, discounts given, refunds, **net sales**, cost of goods, **gross profit**, pounds taken |
| Till and online | Orders, net sales and average for the till and for the online store, and the till's share |
| Payment methods | Cash USD, Cash LBP, Card, Bank transfer, Exchange credit; and how refunds went back |
| Cashiers | Sales, discounts, refunds, net sales and average per cashier |
| Registers | Sales, refunds and net sales per register |
| By day | Sales, gross, refunds and net per day |
| Busy hours | Sales per hour of the day |
| Products | Units sold and returned, net sales and profit per product (top 50 on screen, all in the downloads) |

**Downloads:** **Download Excel** gives one workbook with every table on its own sheet (Summary, By day, Payment
methods, Cashiers, Registers, Hours, Products), money as numbers so it adds up. Each table also has a CSV button. CSV
files open in Excel with accented names intact, and a cell that starts like a formula is written as text.

## How the figures are worked out

- **Sales count on the day they were made, refunds on the day they were given** (as the shift report does), so a
  day's net sales is what really came in that day. A return of an older sale lowers the day it was given.
- **Days and hours** are in the store's time zone (Settings).
- **Cost of goods**: each till sale now keeps the cost of each unit at the time of the sale (`OrderItem.unitCost`), so
  changing a product's cost later never rewrites past profit. Sales made before this change use the product's cost
  today. Items that came back sellable are taken back out of the cost; damaged ones stay a loss.
- **Missing costs** are never guessed: when units were sold with no cost entered, the profit is marked as an
  estimate, probably too high, and the number of such units is shown.
- **Products**: each line's sales are after its share of the sale's discount; a return's refund is shared among its
  items by what they sold for.
- **Online** is orders placed and not cancelled, less refunds (the same basis as Reports › Overview).
- Gross profit is before running costs, ads and delivery: those are in Reports › Profit.

## Database

`prisma/migrations/20261212180000_order_item_cost`: `OrderItem.unitCost` (optional). Additive. Filled on till sales
from now on; empty on older orders and on online orders (online checkout is unchanged).

## API

`GET /api/admin/reports/till?start=YYYY-MM-DD&end=YYYY-MM-DD` (or `?days=`). `reports.view`. Refuses a range with
more than 20,000 sales rather than show wrong totals.

## Tests

- `tests/pos-report.test.ts`: a worked example (discount shares, kept and current costs, a sellable return, pounds,
  cashiers, registers, hours in Beirut time, product refunds, online comparison), the sheets, CSV safety, and the
  Excel file (zip structure, CRC, sheet names).
- `tests/db/pos-report.dbtest.ts` (real PostgreSQL): a sale keeps its cost after the product's cost changes; the
  report's cashier, register and product rows after a return.
- The Excel writer's output was opened with LibreOffice and openpyxl.
