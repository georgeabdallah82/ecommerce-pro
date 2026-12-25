# Purchase orders from "What to reorder" (December 2026)

Inventory > **What to reorder** already lists what is running low, grouped by supplier, with how many to buy. That
list can now become draft purchase orders in one click.

## How it works

- **Draft purchase orders for every supplier** (top of the page) makes one draft per supplier from the quantities in
  the "Buy" boxes. Each supplier's card also has its own **Draft purchase order** button for that supplier alone.
- The supplier is the product's **Vendor**, as on the rest of the page. Products with no vendor go on one draft with
  no supplier.
- Each item is priced at the **last cost paid**: the unit cost on the most recent purchase order that received it.
  A product never received on a purchase order uses its own cost. One with neither gets 0, and the draft's note says
  how many items still need a cost.
- Quantities of 0 are left out. The page's "about $X" totals now use the same last costs.
- After saving, the page links to each new draft (number, supplier, total). Open it to check prices, pick the location
  and VAT, then order and receive it as usual.

Nothing is ordered, received or posted to the books by this: they are drafts until someone orders them. Only staff who
manage purchase orders (`purchaseOrders.manage`) see the buttons; anyone with `inventory.view` still sees the list.

## How it's built

`lib/reorder-po.ts` (last costs, grouping, creating the drafts in one transaction, each in the activity log as
`purchase_order.created` with `from: reorder`), `app/api/admin/purchase-orders/from-reorder`,
`components/reorder-admin.tsx`. No database change.
