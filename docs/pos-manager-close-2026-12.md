# A manager ends a shift a cashier left open (December 2026)

**The problem the owner raised:** a cashier leaves during the day and signs out or closes the browser without ending
their shift. Until now that shift stayed open with no way to end it from the admin:

- the register stayed "in use", so no one else could open it;
- the admin could not disable it;
- the drawer was never counted.

## What a manager does

1. **Admin › POS** shows an **Open now** list. It holds every shift not yet ended, however old, with the register,
   the cashier, when the shift started and when it was last used ("stepped away" if the cashier locked it).
2. **End this shift** opens a short form:
   - **Dollars counted** and **Pounds counted**: the manager counts the drawer, blind, as the cashier would;
   - **Why you are ending it**: required, e.g. "Cashier left at 4 pm without ending the shift".
3. **End the shift** closes it and shows the usual end-of-shift report: expected vs counted, and the difference.
   The report says **Ended by <manager> (manager)**, and the reason is kept as the shift's note.
4. The register is free again at once, for anyone.

Only staff with **pos.approve** (managers and the owner) see the button; others see "A manager can end it". The day
report links its "Still open" shifts to this list.

## What the system makes sure of

- **Nothing more is sold on that shift.** The shift is locked before it is counted, so a sale the cashier is making
  at that moment is refused and not recorded. If a sale landed while the manager was counting, the count is refused
  ("Count the drawer again"), the same rule as when a cashier ends their own shift.
- **The cashier is told.** When they come back (within a day), the POS says "Your shift on Front counter was ended
  by <manager> at 16:05, who counted the drawer. Open a register to sell again."
- **Who and why are on record:**
  - `closedById` is the manager, and the reason is stored in the shift's note;
  - an audit entry `pos.shift_closed_by_manager` records the counts and the reason;
  - a difference above the allowed amount is recorded as approved by the manager who ended the shift.
- **Everywhere it shows:**
  - Admin › POS › Recent shifts: "Closed … by <manager>";
  - the end-of-shift report: "Ended by";
  - the day report: in the shifts table, in the timeline ("<manager> ended <cashier>'s shift on <register> (<reason>)"),
    and in the manager approvals list.

No database change: it uses the shift's existing `closedById`, `closeNote` and `closeApprovedById`.

## Code

- `lib/pos-shift.ts`: `managerCloseShift`.
- `app/api/admin/pos/shifts/route.ts`: `POST`. Needs pos.approve; writes an audit entry; no-store.
- `components/admin-pos-close-shift.tsx`: the form.
- `components/admin-till-settings.tsx`, `app/admin/pos/page.tsx`: the **Open now** list.
- `app/api/pos/session/route.ts`, `components/pos-register.tsx`: the message to the cashier.
- `lib/pos-activity.ts`, `components/admin-pos-day.tsx`: the day report.

## Tests

- `tests/db/pos-manager-close.dbtest.ts` (real PostgreSQL, 5 tests):
  - a reason is required, and an unknown shift or a negative count is refused, with nothing changed;
  - the shift closes with the count, recorded as ended by the manager, and an exact drawer needs no approval;
  - afterwards the cashier cannot sell on it, the register opens for another cashier, and it cannot be ended twice;
  - a stepped-away shift can be ended too, and a short drawer is approved by the manager;
  - the day report shows who ended which shift, and why.
- `tests/pos-security.test.ts`: ending a shift needs pos.approve, writes an audit entry, and needs a reason.
- Browser walkthrough on the built Worker (16 checks):
  - the register shows "in use" to others while the shift is open;
  - Open now lists the shift with when it was last used;
  - the form needs a count and a reason;
  - the report shows "Ended by" and the reason;
  - the register is free again;
  - the cashier's stale screen cannot complete a sale, and nothing is recorded;
  - the cashier is told who ended their shift;
  - the day report shows it;
  - a cashier gets 403 trying to end a shift;
  - axe on the form and the message, no page errors.
