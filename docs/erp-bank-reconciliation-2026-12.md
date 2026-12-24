# Bank reconciliation (December 2026)

Admin › Finance › **Bank reconciliation** (`/admin/bank`) checks the books against the bank. The bank's own
statement is matched, line by line, to the books' **Bank** account. That way the shop knows every dollar the books
say came in or went out really did.

## How it is used

1. **Import the statement.** This takes a CSV from online banking.
   - The columns are found by their headings: date, description, reference, and either one amount column or
     separate money-out and money-in columns. Title rows above the headings and opening/closing balance rows are
     skipped.
   - The person chooses how the bank writes dates: 24/12/2026, 12/24/2026 or 2026-12-24.
   - Amounts can be written as `1,234.50`, `1.234,56`, `(12.00)`, `-12`, `12.00 DR` or `12.00 CR`.
   - A preview shows what will be added. Re-importing the same file, or an overlapping period, adds nothing new.
   - Rows that can't be read are listed by row number.
   - Limits: 1 MB and 5,000 rows.
2. **Match automatically.** A statement line is paired with a book entry only when each is the other's only
   candidate: the same amount, at most 7 days apart.
3. **Match by hand.** This lists book entries on the bank within 45 days, in the same direction, nearest amount first.
   - One statement line can be several book entries, for example one transfer paying three bills.
   - A book entry can belong to only one statement line.
4. **Explain** the lines the books don't have, such as bank charges, a card payout, cash paid in, the owner's own
   money or a running cost. The line is entered in the books on its own date, against the account chosen, and
   matched. A new **Bank charges** account (6600) is added for fees.
5. **Reconcile.** Enter the statement's last day and its closing balance, then **Check** shows:
   - the bank in the books that day;
   - less what the bank had not yet shown by then (cheques not cashed, transfers on their way);
   - what the statement should say;
   - any difference.

   It saves only when every statement line up to that day is matched and the difference is zero.

The tabs also show book entries no statement has shown yet, the matched lines, and the reconciliation history.

## Safety

- **Who can use it:** reading needs `accounting.view`. Importing, matching, explaining and reconciling need
  `accounting.manage` (the owner and admins; a manager reads only).
- **Re-sign-in:**
  - Explaining a line posts a book entry, and unmatching an explained line reverses one. Both need the password or a
    2-step code from the last few minutes, like a manual entry in Books. Without this, typing a statement line by
    hand and "explaining" it would post a book entry with no confirmation.
  - Taking back the latest reconciliation is the owner's (`accounting.reopen`), with the password again.
- **Database rules** (migration `20261224180000_erp_bank_reconciliation`, additive only):
  - a match must be a real book line on the Bank account, for exactly what it moved the account by;
  - matches never add up to more than their statement line;
  - a statement line's date and amount never change, and a line with matches can't be deleted;
  - nothing up to the reconciled day can be added, deleted, matched or unmatched;
  - reconciliations only move forward, are never rewritten, and only the latest can be taken back.
- **Locking and the activity log:** every write takes the bank lock (and the ledger lock when it posts) and logs
  itself in the same transaction.
- **Undoing an explanation:** the entry is reversed on its own date, so the pair nets to nothing on every day. A
  month closed since then must be reopened first.

## The first reconciliation

The books start when the shop started using them, and the bank had money before that. For the numbers to meet, the
books need the bank's opening balance: one manual entry in Books, Bank against Owner's equity, dated before the first
statement line. The Reconcile dialog says so.

## Tests

- `tests/bank-reconciliation.test.ts` covers:
  - CSV reading (quotes, separators, amounts, date orders, headings, bad rows);
  - fingerprints for re-imports;
  - suggested matches;
  - the reconciliation check;
  - permissions and re-sign-in;
  - the migration's rules.
- `tests/db/bank-reconciliation.dbtest.ts` runs against a real PostgreSQL in a past year of its own, and puts back
  what it changed. It covers:
  - importing twice;
  - automatic and split matches;
  - the database refusing wrong matches and deletes;
  - explaining into the books;
  - reconciling (wrong balance, unmatched lines, locked period, only forward, taking it back);
  - undoing an explanation on its own date.
