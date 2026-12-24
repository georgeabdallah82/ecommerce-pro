# Stock value and true cost (ERP round 2, December 2026)

Admin > **Finance > Stock value** (`/admin/stock-value`).

## Cost that follows what stock really cost

Every sale already records the product's cost on its line (`OrderItem.unitCost`: website checkout, the till, offline
till sales, draft orders, order edits, free gifts), and Reports > Profit uses it. So profit is as true as the
product's cost. Until now that cost was only ever typed in by hand.

- **Weighted average from deliveries.** When purchase order stock arrives, the product's cost becomes
  (units on hand x old cost + units arriving x their cost) / all units (`lib/stock-value.ts weightedAverage`). No
  cost yet, or nothing on hand: the delivery's cost. A line received at cost 0 changes nothing (it nearly always means
  the order had no cost typed in). Two lines of one product in one delivery count as one at their average.
- It runs inside the receipt's own transaction, after the stock and the supplier's bill (`lib/stock-cost.ts`), so
  stock, bill and cost are kept together or not at all. Each product row is locked first (`FOR UPDATE`): two
  deliveries of the same product at once are averaged one after the other.
- Off switch on the Stock value page ("Stop updating costs from deliveries"), for staff with `inventory.manage`.
  The cost can still be typed by hand on the product as before.

## Cost history, kept by the database

- A trigger on `Product."costPrice"` writes `ProductCostChange` for every change, from any screen, import, the API,
  bulk price changes or a script: old cost, new cost, when. A delivery also records its purchase order number, units
  on hand, units received and their cost. An update that leaves the cost as it was adds nothing.
- The history cannot be changed or deleted (another trigger refuses it).
- A cost below zero is refused from now on (`CHECK ... NOT VALID`: new writes are checked; existing rows are left
  alone, so the deploy cannot fail on old data).
- Shown under Stock value > Cost changes.

## The report

- **Stock at cost** (units on hand x cost), **at selling price**, and the **margin** between them; by product and by
  location; CSV download.
- **Missing a cost**: products with stock and no cost are listed and left out of the value, with a filter to find them.
  Stock below zero counts as 0 (and is flagged: a stock count puts it right).
- **Slow and dead stock**: days since the product last sold (cancelled and refunded orders don't count), units sold in
  90 days, days of stock left at that pace, and bands: sold in 30 days, 30-89, 90-179, 180+ days, never sold, new
  (under 30 days). "Not sold in 30+ days" shows the money tied up.
- Needs `reports.view` (owner, admin, manager).

## Checked

- `tests/stock-value.test.ts` (10): the average, deliveries without cost, grouping lines, valuation by location,
  missing cost and negative stock, slow bands, the wiring order in the receipt and the migration's triggers.
- `tests/db/stock-value.dbtest.ts` (7, real PostgreSQL): 10 at 10.00 + 10 at 20.00 = 15.00 with its history row;
  first cost from a delivery; cost-0 deliveries ignored; two deliveries of one product at the same moment (27.50, two
  history rows); the off switch; a later edit in the same transaction is not labelled as the delivery; raw SQL edits
  recorded, history protected, negative costs refused; last sale and 90-day units from real orders with cancelled
  ones left out.
