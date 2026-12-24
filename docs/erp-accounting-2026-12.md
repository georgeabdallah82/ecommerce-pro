# The books (ERP round 3, December 2026)

Admin > **Finance > Books** (`/admin/books`): profit and loss, balance sheet, the journal, any account's ledger, tax
collected by month, and month close. Double-entry, in the store's currency, whole cents.

## Where the entries come from

The books are posted from the shop's own records by a posting run (`lib/accounting-sync.ts`), not by hooks in checkout
or the till, so the busiest code is unchanged. Each record makes one or more *documents*; the run works out what each
document should have posted (`lib/accounting.ts`) and posts only the difference from what it already did.

| Record | Entry (debit / credit) | Dated |
|---|---|---|
| Online order paid by card, transfer or wallet before delivery | card, bank or credit / customer prepayments | order day |
| Online order delivered (or refunded after delivery) | cash (COD), the prepayment, bank, or customers who owe; discounts / sales, delivery charged, tax collected | delivery day |
| Till sale | each tender to its account (cash, card, bank, customers who owe, gift cards and store credit, loyalty coins); differences to rounding | sale day |
| Cost of goods for a sale | cost of goods sold / stock, at the cost recorded on each line | sale day |
| Refund | refunds (or the prepayment, if never delivered) / where the money went back | refund day |
| Goods returned to stock | stock / cost of goods sold | return received |
| Supplier bill (purchase order / other) | stock or other supplier costs / suppliers to pay | bill day |
| Supplier payment | suppliers to pay / cash or bank | payment day |
| Running cost (Reports > Profit), each month due | running costs / bank | its day each month |
| Till cash: petty cash, bank deposit, owner drawings, cash in, adjustment | per type / cash | when recorded |
| Till closing over or short | cash / cash over and short (or the reverse) | closing day |
| Customer account payment | the way they paid / customers who owe | payment day |

- A first run posts everything; a repeated run posts nothing; an edited order gets one adjustment entry; a voided
  bill or payment gets a reversing entry; a deleted running cost or an order removed before launch is reversed.
- Runs: when Books is opened and the last run is over 5 minutes old (only changed orders), "Bring up to date", and
  in full every day (`/api/internal/daily`).
- Each batch is one transaction that takes the ledger lock first: two runs at once never post a difference twice.
- **Manual entries** for what the records don't show: opening balances, the owner putting money in, a loan, a
  correction. They must balance. A manual entry is undone by **Reverse** (once); entries from records are corrected by
  changing the record.

## Closing a month

Close a month that has ended (Books > Months): the books are brought up to date first, then the database refuses any
journal entry, supplier bill or supplier payment dated in that month. Something that happens later for it (a refund
of a sale from a closed month) is posted on the first open day, today, and says "late: from <date>, a closed month".
Only the owner reopens a month.

## Hardening

- **The database keeps the books right**, whatever the code does (migration `20261224135549_erp_accounting`):
  every entry balances (checked when its transaction commits); each line is a debit or a credit, positive, never both;
  entries and lines are never changed or deleted; nothing is dated in a closed month (entries, supplier bills and
  payments). The posting code also checks balance before writing, so the commit-time rule is a last resort.
- **Permissions**: `accounting.view` (owner, admin, manager), `accounting.manage` (owner, admin: manual entries,
  closing, bringing up to date), `accounting.reopen` (owner only; custom roles cannot be given it).
- Manual entries, reversals, closing and reopening need the password or a 2-step code from the last few minutes, and
  are logged in the same transaction.
- Entry numbers (JE-000001) come from a counter inside the transaction.

## Not yet

- Gift card sales and loyalty coins earned are not posted as liabilities when issued (only when spent at the till).
- Stock counts and write-offs are not posted: compare Stock (1200) with Finance > Stock value and post the difference
  as a manual entry to Stock adjustments (5100).
- Amounts in a currency other than the store's are left out (counted in the run's result).
- The Android app does not show the books yet.

## Checked

- `tests/accounting.test.ts` (19): every order case (COD, card ahead, delivered, bank transfer owed and paid, till
  tenders, cancelled, refunds four ways, restock), 400 random orders all balanced, the difference engine, closed-month
  dating, bills, payments, running costs by month, the till's drawer, reports, permissions and the migration's rules.
- `tests/db/accounting.dbtest.ts` (8, real PostgreSQL): posting and re-posting, an edited order, bills and a voided
  payment, three runs at once, the database refusing unbalanced and changed entries, manual entries and reversal,
  closing March 2001 (late refund dated today, closed-month bills and entries refused, reopen), and the balance sheet
  balancing with profit matching the profit and loss.
- On the local database's few hundred test orders: the first run posted 355 entries in 1.5 s, two more runs posted 0,
  debits equal credits.
