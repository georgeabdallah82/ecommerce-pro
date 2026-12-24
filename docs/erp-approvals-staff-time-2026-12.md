# Approvals and staff time (ERP round 4, December 2026)

## Approvals

Admin > **Finance > Approvals** (`/admin/approvals`). The owner sets limits ("Limits", needs a fresh sign-in):

| Rule | Needs a second person when |
|---|---|
| Refunds | a refund from the admin (orders, refunds, returns, order edits, the app) is this much or more. Till refunds keep their manager PIN. |
| Supplier payments | a payment to a supplier is this much or more |
| Purchase orders | a purchase order worth this much or more is confirmed (leaves draft) |
| Price cuts | a product's price is lowered by this percent or more |

All four ship **off**. With a rule on:

1. The person does the action as usual. Above the limit it stops with "Sent for approval: …" and files a request
   (once: asking again reuses it). People who may decide get a notification.
2. Someone else with `approvals.decide` (owner, admin, manager by default) approves it, or turns it down with a reason,
   after confirming it is them. The requester gets a notification.
3. The person does the action again; it goes through. The approval is used up: one approval, one action. It must be
   used within 7 days; for a price cut it is for that exact new price.

Products > Change prices sends every price cut in a batch for approval at once, and once all are approved, applies them.

### Hardening

- **The database enforces the rules on every path** (migration `20261224142140_erp_approvals_time`): triggers on
  refunds (`PaymentTransaction`), `SupplierPayment`, `PurchaseOrder` (confirming, or creating already confirmed) and
  `Product` (price) refuse the write above the rule unless the transaction names an approved, unused, unexpired request
  for that record and amount; the request is then marked used in the same transaction. A path that does not file the
  request itself (an import, the API, undoing a bulk price change) shows "This needs a manager's approval first".
- **Nobody approves their own request**: refused by the app and by a database check.
- Requests only move forward (waiting → approved / turned down / withdrawn; approved → done / withdrawn), their record
  and amount cannot change, and they are never deleted.
- Setting limits is the owner's alone (`approvals.rules`, cannot be given to a custom role).
- Requests, decisions, withdrawals and limit changes are in the activity log.
- Refund approval is checked before the refund is written as pending, which is before the card gateway is asked, so
  no money moves without it.

## Staff time

Home > **Staff time** (`/admin/staff-time`), for every staff member.

- **Clock in / clock out** for yourself. One open clock-in per person (a unique index: pressing twice, or on two
  devices at once, makes one).
- With `staffTime.manage` (owner, admin, manager): everyone's hours and days for any dates, who is in now, stints over
  14 hours flagged (a forgotten clock-out), **correct** times or **add** missed hours (with a reason, logged with the
  times before and after; never your own), and **commission rates** per person.
- **Commission**: a percent (up to 50%) of what the person rang up at the till, without tax, less refunds on those
  sales in the same dates.
- Corrections, added hours and rates need a fresh sign-in.

## Checked

- `tests/approvals-staff-time.test.ts` (8): when a rule applies, hours and commission arithmetic, every gated path
  calling the gate before its write, the migration's triggers and checks, permissions and fresh sign-ins.
- `tests/db/approvals-staff-time.dbtest.ts` (8, real PostgreSQL): a large refund refused without approval (and by the
  database when the gate is skipped), one request however often asked, self-approval refused (app and database),
  approved once then used up, expired and other-record approvals refused, till refunds unaffected, request history
  protected; supplier payment, purchase order and 99% price cut gates; three clock-ins at the same moment make one;
  corrections (not your own), and hours in the report.
- Browser walkthrough under the real Worker (18 checks): the owner sets a $50 limit on supplier payments; an admin's
  $60 payment is sent for approval and they cannot approve it; the owner approves; done again it is recorded; the next
  one needs approval again; approving your own is refused by the server; support clocks in and out and sees only their
  hours; a manager corrects support's times (not their own); phone layout; no page errors.

## Not yet

- The Android app shows neither approvals nor staff time yet.
- Commission is on till sales only; online sales have no salesperson.
