# POS employees, void history and held returns (December 2026)

Step 3b of the ERP comparison (docs/pos-hub-2026-12.md). Three modules that were "planned" on Admin › POS are now real.
No existing feature changed; the migration only adds one table.

## Employees (Admin › POS › Employees, `/admin/pos/staff`)

Everyone who can sell at the POS (staff whose role or custom role has "POS (point of sale)"), with what each may do
(sell, discount, approve), their own discount limit and the registers they may open.

- **Who sees it:** settings.view. **Who changes it:** settings.manage. Each change is in the audit log
  (`pos.staff_settings`, with the settings before and after).
- **Discount limit:** a person's own limit replaces the shop's (POS settings) for them, at the cart, at the sale and on
  the POS screen. Empty = the shop's. A discount above it still goes through with a manager's PIN, as before. The owner
  (Super admin) has no limit, as before.
- **Registers:** tick the registers a person may open. None ticked = all of them. The POS only offers those registers,
  and the server refuses any other one ("You are not set up to use this register").
- Roles and permissions themselves are still set in Users & roles.
- Stored as one setting per person (`pos.staff:<userId>`, `{discountLimit, registers}`), so no table was needed.
  Code: `lib/pos-staff.ts`, `app/api/admin/pos/staff`.

## Void history (Admin › POS › Void history, `/admin/pos/voids`)

Items taken out of a sale before it was paid:

| Kind | When |
|---|---|
| Item removed | A line was removed from the cart |
| Quantity lowered | A line's quantity was lowered |
| Sale cleared | "Clear sale" with items in the cart |
| Held sale deleted | A held sale was deleted instead of recalled |

- The POS says what left the cart (product, option, how many); the **server** looks up the name and the price at that
  moment, so the value shown is the shop's own price, never one the screen sent.
- Each record has the cashier, their open shift (so the register) and the POS it came from.
- Nothing about stock or money changes: nothing was sold.
- If the connection is down, the POS keeps the voids in its browser and sends them when it can. Each is recorded once
  (a reference per void; sent again, it is not counted twice).
- The list works like the other closed lists: any dates up to 92 days, cashier, register, kind, search by product or
  SKU, totals, and an Excel download. reports.view.
- The **day report** has a "Voids" section: how many, items and value by cashier, with a link to the list for that day.
- New table `PosVoid` (migration `20261217120000_pos_voids`, additive). Code: `lib/pos-voids.ts`, `POST /api/pos/void`
  (pos.sell, at most 600 an hour per cashier).

## Held returns (on the POS)

In the Return dialog, after choosing what comes back, **Hold** puts the return aside (the customer went to fetch the
other item, a manager is busy). "Held returns (n)" then lists them under the search box:

- Choosing one looks the sale up again and puts back what was chosen, the reason and the refund method. Never more than
  is still left to return (something may have been returned since).
- Nothing is refunded until the return is finished. Finishing it (refund or exchange) removes it from the list; the
  bin deletes it.
- Kept in that POS's browser, per cashier, for a day, at most 10, like held sales. Only the sale number and what was
  chosen are kept, never customer details.

## Tests

- `tests/db/pos-staff-voids.dbtest.ts` (real PostgreSQL): personal limit, owner unlimited, refusals, register
  restriction at opening, Employees list (who can and cannot sell), void pricing on the server, replay, nonsense
  refused, no stock change, the list's filters, and the day report.
- `tests/pos-security.test.ts`: the server checks above stay in place.
- Checked on the built Worker in a browser (35 checks): the Employees page (who is listed, save, audit, a bad limit
  refused), a person kept to one register (the other is not offered and the server refuses it), "up to 5%" on the POS,
  each kind of void recorded at the shop price on the open shift, a void made offline sent once when back online,
  a held return (Hold, listed, nothing refunded, no customer details kept, resumed, finished, gone from the list), the
  Void history list and filter, the day report's Voids, Support and a manager without settings.manage refused, no
  accessibility problems (axe) on the new screens, and no sideways scroll on a phone.
