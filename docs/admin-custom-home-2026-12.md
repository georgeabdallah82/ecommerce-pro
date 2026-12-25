# A Home page for each person (December 2026)

Every staff member can choose what their Home (the Dashboard) shows, and in what order.

## Customize Home

The **Customize Home** button at the top of Home opens a list of the blocks. Tick or untick a block to show or hide
it, and use the up and down arrows to move it. **Save** keeps the choice on the staff account, so it is the same on
every device. **Back to the standard Home** undoes it.

| Block | What it shows |
| --- | --- |
| Needs your attention | What is waiting for you, from the notifications center (orders to confirm, approvals, low stock, overdue bills, ...) |
| Quick counts | Orders to fulfill, low stock, reviews to approve (hidden at first: it repeats part of the block above) |
| Today at a glance | Sales, orders, visitors and conversion today |
| My saved views | Your saved list views (docs/admin-saved-views-2026-12.md); nothing when you have none |
| Orders per month and this month so far | The charts |
| Sales | Net sales against a year earlier |
| Recent orders and low stock | |
| Top products and recent activity | |

Blocks about money, stock or staff activity still show only to people allowed to see them, whatever they choose.
A block added in a later version appears in its standard place for everyone, after the block before it.

## Code

- `lib/admin-home-layout.ts`: the blocks and the saved layout (`Setting` key `admin.homeLayout:<userId>`).
- `app/api/admin/home-layout/route.ts`: saves the signed-in person's layout (a personal preference, not in the
  activity log).
- `app/admin/page.tsx`: draws the blocks in the person's order; `components/admin-home-blocks.tsx`: the dialog and
  the saved-views block.
- Tests: `tests/admin-home-timeline-tables.test.ts`.
