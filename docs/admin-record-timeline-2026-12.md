# One timeline per record (December 2026)

Order, customer and supplier pages show a **Timeline**: everything that happened to that record, newest first,
grouped by day, with who did it where the shop knows.

## What each timeline shows

- **Order** (Orders > an order, replacing the old *History* panel): status changes (shown once, with the staff
  member who made the change), payments, refunds, notes, edits to the order's details or items, driver reports,
  WhatsApp confirmations, and the emails sent about the order (the ones whose subject has the order number).
- **Customer** (Customers > a customer): the account being created, every order (linked), invoices and payments
  on account, reminders, write-offs and terms, store credit and coin changes, tags, edits to their details, reviews
  they wrote, and the emails sent to them.
- **Supplier** (Supplier bills > a supplier's statement): bills and payments recorded or voided, with who did it, and
  the purchase orders to that supplier (linked). Not printed with the statement.

The first 15 entries show; *Show all* lists up to 120. Nothing new is stored: the timeline is read from records the
shop already keeps (the activity log, order history, payments, notes, the email log, orders and purchase orders).

## Access

`GET /api/admin/timeline?type=order|customer|supplier&id=…` checks the permission of the record's own page:
orders.view, customers.view or payables.view. A supplier is found by its exact name.

## Code

- `lib/record-timeline.ts`: the three timelines and the plain-words labels for activity-log actions
  (`describeAudit`; an action without a label reads as its name).
- `components/record-timeline.tsx`: the panel (loads itself; reloads when the page changes the record).
- Tests: `tests/admin-home-timeline-tables.test.ts`, `tests/db/admin-timeline-notices.dbtest.ts`.
