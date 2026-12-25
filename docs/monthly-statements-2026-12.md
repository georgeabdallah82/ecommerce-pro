# Monthly statements by email (December 2026)

Each month, every customer who owes something can get their statement by email automatically, with a link to view
and pay each open invoice.

## Turning it on

Admin > Finance > Customer accounts > **Monthly statements** > Change: tick "Email every customer who owes something
their statement each month" and choose the day (1st to 28th, so every month has it; the 1st by default).

On a customer's page, the "Remind them" box says whether they get it and when it last went, with **Stop for this
customer** / **Turn back on**.

## What the customer gets

Subject: "Your statement from <shop>, <Month Year>". The email contains:

- What they owe in total, and how much of it is overdue.
- One line per open item: the invoice number (or the POS sale number for a sale on account), its date, what is
  left to pay, and either its due date or how many days overdue it is.
- For an invoice whose private link is on, "View and pay it here: <link>" (card payment or transfer receipt).
  Invoices in pounds also show the pounds left.
- Any credit they have with the shop.
- A closing line: "If you have already paid, thank you…".

## When it goes

- The morning run (`app/api/internal/daily`) sends statements from the chosen day to the end of the month. If a
  morning is missed, the next one catches up.
- Each customer gets one a month. The month is recorded in the activity log (`receivables.statement_sent`) before
  the email goes, so two runs at once send one email. If the email fails, the record is removed and the next morning
  tries again.
- At most 50 a morning; any others go the following mornings of the same month.
- Customers are left out when they have nothing owed, statements turned off, or no real email address
  (phone-only accounts). WhatsApp stays a manual reminder.

Statements are separate from the automatic overdue reminders: each has its own switch, settings and per-customer off
switch.

## Code

- `lib/monthly-statements.ts`. Settings key `receivables.monthlyStatements`. `CustomerAccount.statementsOff`
  (migration `20261226130000_monthly_statements`).
- `app/api/admin/receivables/route.ts`: actions `statement-settings`, `statements-off`.
- `components/admin-receivables.tsx` (MonthlyStatements panel), `components/admin-customer-receivable.tsx`.
- Tests: `tests/monthly-statements.test.ts`, `tests/db/monthly-statements.dbtest.ts`.
