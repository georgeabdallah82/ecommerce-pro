# Repeat invoices (December 2026)

For customers you bill on a schedule (a monthly supply, a yearly service): set the invoice up once and it is made on
its day.

## Setting one up

Admin > Finance > Customer accounts > **Repeat invoices** > **New repeat invoice**, or **Repeat invoice** on a
customer's statement:
- **First invoice on**: today or later, on the 1st to the 28th (so every month has that day);
- **Every**: month, 3 months, 6 months or year;
- **Last invoice on** (optional): none after that date;
- **Email each invoice to the customer**, with its pay link (on by default);
- the lines, an optional note and reference, the same as an invoice.

A repeat invoice is a plan: the customer owes nothing until an invoice is made from it.

## What happens

- The morning job (`/api/internal/daily`) makes each one due as an **ordinary invoice**, dated its scheduled day and
  due by the customer's payment terms. It appears on their statement, in the books and in the reminders like any other.
  It runs before the automatic reminders, so a new invoice is never chased the day it is made.
- Emailed when asked and the customer has an email address. It is the same email as **Email to customer**: the A4
  invoice and its link, where they can view it and pay by card.
- The next date moves on (every 1, 3, 6 or 12 months, same day). After the last date the repeat ends by itself.
- One invoice per repeat per morning. If the job missed days, it catches up one invoice a morning.
- Each invoice's clientRef is `repeat:<id>:<date>`, under a lock on the repeat, so a run that is repeated, or two at
  once, make one invoice for that date.
- If an invoice can't be made (for example, its month is closed in the books), nothing is made. The reason shows on
  the repeat ("Last try: …") and the next morning tries again.

## Changing one

- **Pause**: no invoices until **Resume**. Resumed, it continues from the next scheduled day from today; the dates it
  missed while paused are skipped.
- **End**: no more invoices. Invoices already made stay as they are.
- The amount, lines and schedule never change (database rule). For a new price, end it and set up a new one.
- Everything is in the activity log: `receivables.repeat_created`, `_paused`, `_resumed`, `_ended`, and each invoice's
  `receivables.invoice_created`, which names the repeat.
