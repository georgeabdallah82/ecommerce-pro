# Month-end pack for the accountant (December 2026)

One Excel file per month with everything an accountant asks for at month end, so nobody has to export eight reports
by hand.

Admin > Finance > **Books** > **Months** tab: each month has a **Month-end pack** link. It downloads
`month-end-pack-YYYY-MM.xlsx`. Anyone who can see the books (`accounting.view`) can download it. A month that hasn't
started yet can't be downloaded; the current month can (it shows the month so far).

## What's in it

| Sheet | What it shows |
|---|---|
| Summary | Shop, month, when the file was made, whether the month is closed, the month's income, cost of goods, gross and net profit, VAT to pay, and at the month end: cash and bank, what customers owe, what is owed to suppliers, and whether the balance sheet balances |
| Profit and loss | Income and expense accounts for the month |
| Balance sheet | Assets, liabilities and equity at the last day of the month |
| Trial balance | Every account's debits and credits in the month and its balance at the month end |
| Journal | Every journal line dated in the month: date, entry number, what, where it came from, account, debit, credit |
| VAT | VAT collected and paid in the month, and the VAT to pay or reclaim |
| Customers owe | Account customers' balances at the end of the month, by how late (not due, 1-30, 31-60, 61-90, over 90 days) |
| Owed to suppliers | Unpaid supplier bills at the end of the month, by age |

Amounts are numbers in the store currency (not text), so the accountant can add them up and pivot them.

## "At the end of the month"

The "Customers owe" and "Owed to suppliers" sheets show the position on the last day of the month, not today's:
- An invoice counts from its issue date, even if it was entered later with an earlier date.
- A payment counts from the day it was recorded.
- An invoice or supplier bill voided **after** the month still counts in that month. One voided during or before the
  month doesn't.

So the pack for a closed month stays the same however many times it is downloaded.

## Limits

A month with more than 50,000 journal lines is refused with a message, because one file can't hold it reliably.
The books are brought up to date (the same sync the Books page runs) before the file is made.
