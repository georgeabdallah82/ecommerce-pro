# Returns to suppliers (December 2026)

Damaged, wrong or expired goods going back to a supplier are now recorded against the bill they came on. Before,
the only way to handle a return was to void the whole bill.

## How it works

Admin > Finance > Supplier bills > Bills > **Return goods** on a bill.

- **Choose how many of each line go back.** Lines come from the bill at its unit costs. You can't return more than
  the bill delivered, across all returns.
- **Their VAT comes back too.** If the bill had VAT, the return takes the same share of it as the goods. The last
  return gets exactly what is left, so the returns never add up to more than the bill.
- **Stock.** A purchase order's bill put the goods into stock, so the return takes them out of that order's
  receiving location. If fewer are free there (not reserved for orders), the return is refused. A bill typed in by
  hand put nothing into stock, so nothing leaves stock.
- **What you owe.** The return total comes off what you owe that supplier. If they also pay money back now
  (cash, bank transfer or card), only the rest comes off. If the return is worth more than the bill's balance,
  the extra is credit that their next bills use up, as with any payment ahead.
- **Supplier statement.** The credit shows with the payments as "Returned goods", with the return's number
  (RET-00001) as its reference.

Saving a return asks for your password or 2-step code if you haven't confirmed it in the last few minutes, the same
as voiding.

## The books

| | Debit | Credit |
|---|---|---|
| Credit taken off what is owed | Supplier payables | |
| Money paid back now | Cash / Bank / Card | |
| The goods (purchase order bill) | | Stock |
| The goods (bill typed in by hand) | | Supplier costs |
| Their VAT | | VAT paid (to reclaim) |

The credit row (method RETURN) posts nothing by itself, so nothing is counted twice. The VAT summary lists returns as
"Returns to suppliers".

## Rules the database keeps

- A return and its lines are never changed or deleted. A return made by mistake is answered with a new bill.
- A bill line is never returned more times than it was billed, and only from its own bill.
- The return's credit is never voided, and it skips the supplier payment approval because no money leaves.
- A bill with goods returned from it can't be voided.
- No return can be dated in a month whose books are closed.
- The amounts must add up: money paid back is between 0 and the total, a payback method is required when there
  is one, and the credit row exists exactly when not everything was paid back.

## Code

- `prisma/models/payables.prisma`: SupplierReturn and SupplierReturnLine. Migration `20261226100000_supplier_returns`.
- `lib/supplier-returns.ts` (reads and writes), `lib/supplier-returns-shared.ts` (the VAT share, the payback methods).
- `lib/accounting.ts`: `supplierReturnPosting`. `lib/accounting-sync.ts` loads returns.
- `app/api/admin/payables/route.ts`: `GET ?returnable=<billId>` and `POST { action: 'return' }`.
- `components/admin-payables.tsx`: ReturnDialog.
- Tests: `tests/supplier-returns.test.ts`, `tests/db/supplier-returns.dbtest.ts`.
