# Bulk actions on admin lists (December 2026)

Tick several rows on a list and act on all of them at once.

## Orders

The bar above the list (when orders are ticked) now offers every step:

- **Confirm**, **Start preparing**, **Send out for delivery**, **Mark delivered**, **Cancel**. Each acts only on
  the ticked orders that can make that step from where they are (lib/orders.ts); the confirmation says how many
  will change and how many are left as they are. Each order is still updated on its own, a few at a time, with
  the same checks, emails and stock changes as from the order itself. Marking delivered records cash-on-delivery
  orders as paid (cash collected), as it does for one order.
- **Print packing slips** opens the packing slips of the ticked orders (up to 100) in a new tab.

## Products

The bulk bar's *More* menu adds:

- **Change prices**: opens Products > Change prices with the ticked products already chosen.
- **Print barcode stickers**: opens Barcode stickers showing only the ticked products, one sticker each to start
  (codes that can't print are left at zero). *Only the N chosen* switches back to every product.

The existing Activate, Draft, Archive, Delete, Feature and Unfeature stay as they were.

## Customer accounts

Staff who can manage customer accounts get a tick box on each row and **Email reminders** for the ticked
customers. Each reminder goes through the same action as *Remind* on the customer's statement, so the server's
rules still hold: customers who owe nothing, have no email address, or were already reminded today are skipped,
and the result says how many were sent and why any were skipped.

## Customers (already there)

Activate, disable, delete and tag several customers at once were already on the Customers list.

## Code

- `components/orders-admin-shopify.tsx`: `bulkStatus` and the bulk bar.
- `components/admin-products-list.tsx`, `app/admin/products/prices/page.tsx` (`?ids=`), `components/bulk-prices.tsx`
  (`preset`), `app/admin/inventory/labels/page.tsx` (`?products=`), `components/barcode-labels.tsx` (`chosen`).
  Ids from the address are checked (letters, digits, `-`, `_`; at most 200) before they reach the database.
- `components/admin-receivables.tsx`: the tick boxes and `remindPicked`.
- Tests: `tests/admin-bulk-actions.test.ts`.
