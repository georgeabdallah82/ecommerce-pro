# Automatic overdue reminders (December 2026)

Customers who owe money past its due date can be emailed a reminder automatically. **It is off until you turn it on**:
Admin > Finance > Customer accounts > **Automatic reminders** > Change.

## The settings

- **First reminder, days after the due date** (1 to 60, default 3).
- **Then every (days)** (3 to 60, default 7). A reminder you send by hand (Email reminder or WhatsApp on a statement)
  counts, so a customer you just reminded isn't emailed again a day later.
- **At most, for the same overdue amount** (1 to 10, default 3). Once the customer pays their oldest overdue charge, the
  count starts again for the next one.

## What the customer gets

One email (subject "Payment reminder from <shop>") with:
- their balance and how much is past due (the same words as the reminder on the statement);
- each overdue invoice, its amount still owed and due date, and its private link, where they can view it and pay by
  card (docs/invoice-online-payment-2026-12.md). A link you turned off or that is past its last day isn't included.

## Who is left out

- customers with **Automatic reminders: Stop for this customer** on their statement (you can turn it back on there);
- customers without a real email address (accounts made by phone). Remind them on WhatsApp from their statement;
- customers with nothing overdue, or overdue fewer days than the first reminder waits for.

On each customer's statement, "Automatic reminders:" says what today's run will do for them and why.

## How it runs

- In the morning job (`/api/internal/daily`), at most 50 emails a run.
- Each one is taken in the database before sending (`receivables.reminder_sent` in the activity log, with
  `auto: true`), so an overlapping run or a staff member pressing Remind sends one email, not two.
- An email that couldn't be sent doesn't count, and the next run tries again. If email sending isn't set up, the run
  stops and sends nothing.
- Changing the settings or a customer's switch is in the activity log (`receivables.reminder_settings`,
  `receivables.reminders_switched`).
