# Saved views on admin lists (December 2026)

A staff member can save the filters they use often on a list page under a name, and open them again in one click.

## How it works

- **Filters live in the address.** On the list pages below, choosing a view, filter or search updates the page
  address (for example `/admin/orders?view=prepare&q=beirut`). Reloading, going back or sharing the link opens
  the list exactly as it was. Only filters that differ from the page's defaults appear in the address.
- **Save this view.** When the list is filtered, a *Saved views* bar above it offers *Save this view*: type a name
  and save. The view shows as a chip on that page (ticked when it's the one showing), in the sidebar of the page's
  area under *Saved views*, and in Ctrl K search (by name; the empty search lists the first five).
- **Remove** a view with the × on its chip.
- **Personal, on the account.** Views are saved per staff member (`Setting` key `admin.savedViews:<userId>`,
  at most 30) through `PUT /api/admin/saved-views`, so they are the same on every device. They are a personal
  preference, so they are not written to the activity log. Someone who loses access to a page stops seeing its views.
- **Area overviews link to filtered lists.** "To confirm" and "To prepare" open Orders on that view; "Sold out"
  opens Inventory on out-of-stock; late customers open Customer accounts on Overdue; supplier bills due soon open
  the Bills tab; reviews to approve open Reviews on Pending; draft purchase orders open on Draft.

## Lists and their filters

| Page | Filters in the address |
| --- | --- |
| Orders | `view` (to confirm, to prepare, out for delivery, delivered, cancelled), `q` |
| Products | `status`, `sort`, `q` (the search that ran) |
| Inventory | `stock` (in stock, low, out), `location`, `q` |
| Customers | `status`, `tag`, `q` |
| Purchase orders | `status` |
| Customer accounts | `show` (who owes, overdue, every account), `q` |
| Supplier bills | `tab` (by supplier, bills, payments), `bills` (not fully paid, overdue, all) |
| Reviews | `tab` (all, pending, approved, featured), `q` |

## Safety

The list of pages and the allowed values for each filter are fixed in `lib/admin-saved-views.ts`. Anything else in
an address or a saved view is dropped: unknown filters, values outside the allowed list, text over 80 characters,
and any address that isn't one of these list pages (including other sites). A saved view therefore can only ever
open one of these admin lists with known filters.

## Code

- `lib/admin-saved-views.ts`: the list pages, reading and writing filters, cleaning saved views.
- `components/admin-saved-views.tsx`: the provider (in `app/admin/layout.tsx`), the bar, and the hook that keeps
  the address in step with the filters.
- `app/api/admin/saved-views/route.ts`: saves the signed-in person's views.
- `components/admin-nav.tsx`: the sidebar group and the search results.
- Tests: `tests/admin-saved-views.test.ts`.
