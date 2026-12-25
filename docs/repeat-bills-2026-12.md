# Repeat supplier bills (December 2026)

Rent, internet, a cleaner: bills that come every month (or every 3, 6 or 12 months) can be set up once. Each is then
made as an ordinary supplier bill on its day, so it shows in what you owe, gets paid like any bill, and reaches the
books. Until it is made, the cash forecast already counts it.

## Setting one up

Admin > Finance > **Payables**, section **Repeat bills** > **Repeat bill**:
- **Supplier** (any name; the ones you already use are suggested) and **what it is for** ("Shop rent").
- **Amount of each bill**, VAT included, and **of which VAT** if the supplier charges it (reclaimed, as on any bill).
- **First bill date** (today or later, the 1st to the 28th so every month has it), **how often**, and optionally a
  **last date** and a contract or reference.

Each bill is dated its scheduled day and is **due by the supplier's payment terms** (Payables > Settings). Its note
says "Repeat bill".

## What happens

- The morning run makes each repeat that is due as an ordinary bill, then moves its next date on. A missed morning is
  caught up the next day, one bill at a time. Two runs at once, or a run repeated, still make one bill per date.
- After its last date it ends by itself.
- **Pause** skips it until **Resume**; resumed, the next bill is on its next scheduled day from then (missed dates are
  not made). **End** stops it for good; bills already made stay. The amount never changes: for a new rent, end the
  old repeat and set up a new one.
- If a bill can't be made (for example its month is closed in the books), the repeat shows "Last try: ..." and the
  morning run tries again the next day.

## The cash forecast

Books > Cash forecast lists each repeat bill still to come as "Repeat bill: Supplier, what it is for (date)", on its
due date. Once the bill is made it is counted as an ordinary supplier bill instead, so nothing is counted twice. Paused
and ended repeats aren't counted.

## How it's built

`RepeatBill` (migration `20261226160000_repeat_bills`, with checks on the amount, VAT, schedule and status),
`lib/repeat-bills.ts`, the morning job (`app/api/internal/daily`), `app/api/admin/payables/repeat` (`payables.view` to
see, `payables.manage` to change), `components/admin-repeat-bills.tsx`, and `lib/cash-forecast-server.ts`. Each bill's
reference is `repeatbill:<repeat>:<date>`; changes are in the activity log as `payables.repeat_*`.
