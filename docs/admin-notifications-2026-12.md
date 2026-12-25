# Notifications center (December 2026)

A bell in the admin's top bar shows how many notices are new, and opens a panel listing what is waiting.

## What it lists

Each notice is shown only to staff who can open the page it links to, and only while something is waiting:

| Notice | Permission | Opens |
| --- | --- | --- |
| New orders to confirm | orders.view | Orders, *To confirm* view |
| Approvals waiting for your decision (never your own request) | approvals.decide | Approvals |
| Return requests to look at | returns.view | Returns |
| Items low on stock | inventory.view | Inventory, *Low stock* filter |
| Transfer receipts to check | receivables.view | Customer accounts |
| Supplier bills overdue | payables.view | Supplier bills, *Bills / Overdue* |
| New wholesale inquiries to answer | customers.view | Wholesale inquiries |
| Reviews to approve | reviews.view | Reviews, *Pending* |
| Customer questions to answer | reviews.view | Questions |

The notices are worked out from the shop's own records each time the bell checks (on every page change, every
minute while the tab is open, and when the tab comes back), so they are never out of step with the lists. Newest first.

## New and read

- A notice is **new** until you open it from the panel or press **Mark all as read**.
- It becomes new again when something newer joins it: a new order, a new review, a bill passing its due date, stock
  moving on a low item. Each notice carries the time of its newest item.
- Read marks are kept per staff member on their account (`Setting` key `admin.noticesSeen:<userId>`), so they are
  the same on every device. They are a personal preference, so they are not in the activity log.

## Alerts on this device

The push alerts for new orders (turn on, test, turn off for this browser) moved from the top bar into the bottom of
the notifications panel, so the top bar has one bell. They work as before (components/order-alerts.tsx).

## Code

- `lib/admin-notifications.ts`: the notices, read marks.
- `app/api/admin/notifications/route.ts`: GET this person's notices; POST `{ keys? }` marks them read.
- `components/admin-notifications.tsx`: the bell and panel (Escape or a click outside closes it).
- Tests: `tests/admin-notifications.test.ts`.
