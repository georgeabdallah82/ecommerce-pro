# Customer invoices and receivables (December 2026)

Admin › Finance › **Customer accounts** (`/admin/receivables`) shows what customers owe the shop, from sales on
account at the POS and from invoices, and how overdue it is.

## What it does

- **List.** Shows every customer who owes, with:
  - the amount, split by how overdue it is (not due, 1–30, 31–60, 61–90, 90+ days);
  - their payment terms;
  - their last payment and last reminder.

  It has search and a filter: who owes, who is overdue, or every account.
- **Invoices.** An invoice is for a sale made outside the till, such as wholesale or an order by phone.
  - Invoices are numbered `INV-00001` and have lines, an optional customer order number and a note.
  - The due date defaults to the customer's terms.
  - A save that is retried (a double tap) still makes one invoice.
  - An invoice that takes the customer above their credit limit is saved and flagged. The limit is for the till.
- **Statement** (`/admin/receivables/<customer>`) shows:
  - what is still owed, with due dates and how many days late;
  - every invoice, with its lines and status (unpaid, part paid, paid, voided);
  - every entry, with the balance after it.

  The statement can be printed, and it downloads as a CSV. Cells that a spreadsheet would run as a formula are made
  plain, and negative amounts stay numbers.
- **Payments** received outside the till are recorded here, by bank transfer, card or cash at the office. Cash at
  the counter is still taken at the POS, so it counts in the drawer.
- **Payment terms** can be set per customer, from 0 days (on receipt) to 365 days. The default is 30. Terms apply to
  new charges. A saved invoice keeps its due date.
- **Reminders:**
  - By email, at most one a day per customer. Two taps at once still send one email.
  - By WhatsApp. This opens a ready-made message on the staff member's phone, with the number made international
    from the store's country.

  Both are logged.
- **Write-offs** cover money the shop gives up on. A write-off can be at most what is owed. It needs a reason and
  goes to **Bad debts** (account 6500) in the books.

## How the numbers are worked out

- The customer's account ledger (`CustomerAccountEntry`) stays the one source of the balance:
  - an invoice adds a `CHARGE`;
  - a void adds an `ADJUSTMENT` taking it back off;
  - a write-off adds a `WRITE_OFF`.
- Money off the account pays the oldest charges first (`lib/receivables.ts` `openItems`). This covers payments,
  returns, write-offs and downward corrections.
- A voided invoice and the entry that voided it cancel each other out.
- A charge with no invoice is due on its date plus the customer's terms. These are the till's sales on account.

## Safety

- **Who can use it:**
  - `receivables.view` lets someone see the screens.
  - `receivables.manage` lets someone invoice, take payments, set terms, send reminders and write off.
  - The owner and admins have both. A manager can see only. Support and editors can do neither.
- **Re-sign-in:** voiding an invoice and writing off need the password or a 2-step code from the last few minutes.
  So does a **correction** on Admin › Customers › a customer's account. Before this, that correction was a write-off
  with no confirmation and no books entry.
- **Paid invoices:** an invoice the customer has paid towards cannot be voided.
- **Database rules** (migration `20261224160000_erp_receivables`, additive only):
  - invoices and their lines are never deleted;
  - an invoice's money, customer and dates never change, and it can be voided only once, with a reason;
  - an account entry's amount never changes;
  - no invoice can be dated in a month whose books are closed;
  - totals must be above zero, and line totals must equal quantity × price.
- **Locking and the activity log:** every write locks the customer first, with the same lock the till uses, and
  writes its activity log entry in the same transaction.

## The books

The posting run (`lib/accounting-sync.ts`) handles these:
- an invoice debits *Customers who owe* and credits *Sales* on its date;
- a voided invoice is reversed on the day it was voided;
- a write-off debits *Bad debts* and credits *Customers who owe*.

## Tests

- `tests/receivables.test.ts` covers:
  - the allocation, due dates and overdue buckets;
  - reminders and WhatsApp links;
  - the postings and permissions;
  - the re-sign-in wiring;
  - the migration's rules.
- `tests/db/receivables.dbtest.ts` runs against a real PostgreSQL and covers:
  - numbering and retries;
  - the database refusing deletes and rewrites;
  - closed months;
  - voiding, payments and write-offs;
  - the books;
  - the one-a-day reminder.
