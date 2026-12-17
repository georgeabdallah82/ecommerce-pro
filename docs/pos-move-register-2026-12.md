# Moving an open register to another POS (December 2026)

A cashier's open register used to be tied to the PC it was opened on: on any other PC they saw "Your register is open
on another POS" and could only sign out. They had to go back to the first PC, or a manager had to end the shift from
Admin › POS › Sessions.

## What changes

On that screen, the cashier can now **move the register to this POS**, with a **manager's PIN**:

- The same shift continues: register, float, sales, cash movements, everything already counted.
- The old PC stops selling into it at that moment. Every sale, cash movement and close checks which POS the shift is
  on, so two PCs can never sell into one drawer. The old PC is told and shows "open on another POS".
- The cashier then sells and closes normally on the new PC. The close counts everything, from both PCs.
- The screen reminds them to bring the drawer's cash, and that held sales stay on the old PC (they are kept in that
  browser).
- A wrong PIN moves nothing; after 5 wrong PINs the manager's PIN locks for 15 minutes, as everywhere at the POS.
- Someone who may approve at the POS (a manager) approves their own move, as with discounts and refunds.

## Where it shows

- **Day report:** in "The day in order" ("Rana moved Front counter to another POS, approved by Maya") and in Manager
  approvals.
- **Manager activity:** type "Register moved", with the cashier and the manager who approved.
- Stored as an activity-log entry (`pos.shift_moved`: register, from and to POS, approver), written in the same
  database transaction as the move, so a move is never unrecorded. No database change.

## Code and tests

- `lib/pos-shift.ts` `moveShift`, `POST /api/pos/shift` with `action: 'move'` (pos.sell, then the manager's approval).
- `lib/pos-activity.ts` `registerMoves`, used by the day report and Manager activity.
- `tests/db/pos-move-register.dbtest.ts` (real PostgreSQL, 5 tests): the other POS is refused before the move; the same
  shift moves and the old POS is refused after it; both sales close in one drawer; the record and its approver; the
  day report and Manager activity.
- `tests/pos-security.test.ts`: the approval comes before the move, in one transaction with its record.
- Browser, two PCs (12 checks): the explanation, the PIN box's reason, a wrong PIN moves nothing, the right one moves,
  the old PC can no longer sell, the close on the new PC expects $50 float + both sales, the day report and Manager
  activity, no accessibility problems.
