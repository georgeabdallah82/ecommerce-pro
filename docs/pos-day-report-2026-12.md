# Shifts, "My sales" and the POS day report (December 2026)

The owner asked three things:

- a clear way for a cashier to start and end a shift;
- a report where cashiers see what they did and sold during the day;
- a full report for the administrator on everything that happened at the POS on a day.

Starting and ending a shift already existed from Phase 2, but ending one was hidden under a button called "Drawer".
This change makes the shift visible, adds the cashier's own report and adds the admin's day report. It reuses the
existing shifts, sales, returns and cash movements. There is no new table and no migration.

## At the POS (pos.yallahaul.com)

| What | How |
|---|---|
| **Start a shift** | Unchanged: after signing in, the cashier picks a register and counts the cash in the drawer (**Open register**) |
| **Shift** button (top bar, was "Drawer") | Opens a menu titled with the register and the start time, e.g. "Shift · Front counter · since 09:02" |
| **My sales: this shift and today** | **New.** The cashier's own totals (sales, total sold, average, items, discounts, returns, net sales, each payment method, pounds taken) and every sale, newest first. Each sale shows time, items, how it was paid and any discount or price change, with a **Receipt** button to reprint or send it. Returns (with damaged items marked) and cash in and out are listed too. **Today** covers all the cashier's shifts that day, each ended shift with its end-of-shift report |
| Cash in or out | Unchanged |
| **Step away (lock the register)** | Was "Suspend the register" |
| **End shift: count the drawer and close** | Was "Close the register and count the drawer". Counting and the end-of-shift report are unchanged |

What a cashier never sees in "My sales":

- **What the drawer should hold:** the drawer is still counted blind, and the expected amount appears only in the
  end-of-shift report, after the count.
- **Customer details:** a sale to a customer's account shows only the short name ("Layla H."), never their email or
  phone.
- **Other cashiers' work:** only the cashier's own shifts are shown.

## In the admin: POS day report (admin.yallahaul.com/admin/pos/day)

It is linked from Admin › POS (top of the page and "Recent shifts") and from Reports › POS ("One day in full"). It
needs **reports.view**, the same as Reports › POS. Pick a day with the date box or the arrows; the address keeps the
day (`?date=2026-12-14`), so a day can be bookmarked or shared with another manager.

The page shows:

- **Headline:** net sales, gross profit (with the units sold that have no cost), returns, and drawer differences.
  It warns when a register is still open.
- **Totals and payment methods:** including refunds by method and pounds taken.
- **Shifts and drawers:** every shift open at any time that day. For each: register, cashier, open and close times,
  sales and net, expected and counted dollars and pounds, the difference (green if exact, amber if over, red if
  short), who approved it, and the cashier's note.
- **Cashiers and registers:** sales, discounts, returns and net for each.
- **Busy hours:** sales and amount per hour.
- **Every sale:** time, number (opens the order), cashier and register, the customer, items, the discount and who
  approved it, price changes with reason and approver, exchanges, how it was paid, change given, and the total.
- **Returns:** the sale, reason, items (damaged marked), how it was refunded, and who approved it.
- **Cash in and out:** with reasons and approvers.
- **Manager approvals:** every discount, price change, refund, cash movement and drawer difference a manager
  approved, in one list.
- **Rate changes** that day.
- **Products:** sold, returned, net and profit.
- **The day in order:** every opening, sale, return, cash movement, rate change and closing, by time.

**Print** prints the page. **Excel** downloads a workbook with all of it, plus one row per item sold. Its sheets: Day,
Shifts, Sales, Items sold, Returns, Cash in and out, Approvals, Rate changes, Timeline, Payment methods, Cashiers,
Registers, Hours, Products.

## Code

| File | What |
|---|---|
| `lib/pos-activity.ts` | `loadActivity` (the rows, for both readers), `activityTotals` (totals from the same rows), `myActivity` (the cashier's own shift or day), `posDayReport` (the day: reuses `tillReport` for the totals and `shiftReport` for each drawer) |
| `lib/pos-day-sheets.ts` | The day report as Excel sheets |
| `app/api/pos/shift/activity/route.ts` | `GET ?scope=shift\|today`. Needs pos.sell; only the signed-in cashier's own shifts; no-store |
| `app/api/admin/reports/pos-day/route.ts` | `GET ?date=YYYY-MM-DD`. Needs reports.view; no-store |
| `components/pos-my-shift.tsx`, `components/pos-till.tsx` | "My sales" and the Shift menu |
| `app/admin/pos/day/page.tsx`, `components/admin-pos-day.tsx` | The day report page |

Days are worked out in the store's time zone (Asia/Beirut by default). A day with more than 5,000 sales, returns or
movements is refused rather than shown cut short.

## Tests

- `tests/db/pos-activity.dbtest.ts` (real PostgreSQL, 5 tests). "My sales":
  - lists only the cashier's own sales, return and cash out;
  - its totals match the list;
  - shows no expected cash;
  - shows the customer as a short name only;
  - another cashier sees nothing of it, even when asking with that shift's id.

  The day report:
  - has every sale, return, movement and shift;
  - shows the customer in full, and the discount and cash-out approvals;
  - has totals that match its lists, and a timeline in order;
  - shows the drawer once a shift ends;
  - refuses a malformed day.
- `tests/pos-security.test.ts` checks that the new routes keep these rules: pos.sell and own shift only, no drawer
  total, a masked customer, and reports.view for the day report.
- Browser walkthrough on the built Worker (25 checks):
  - the Shift menu, and "My sales" totals and list;
  - no drawer total before the count;
  - a receipt opens over the list, and Escape returns to it;
  - "Today", then ending a shift;
  - the admin day report: every section, open and close in the timeline, the Excel download, the previous day and
    back, no sideways scroll at phone width;
  - the links from Admin › POS and Reports › POS;
  - a cashier refused the day report (403), signed out refused "My sales" (401);
  - axe on both pages, no page errors.

  Every earlier POS walkthrough was rerun with the new menu labels and passes.
