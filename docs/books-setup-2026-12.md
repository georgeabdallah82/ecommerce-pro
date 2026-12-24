# Set up the books; the till and expired stock; the last stock changes into the books (December 2026)

## Set up the books (Finance › Books › Set up the books)

The books started empty, but the shop didn't. The page is a short checklist:

1. **What the shop had on its first day.** Enter:
   - the day you started keeping these books;
   - the bank balance that day, as the statement shows it (below 0 if overdrawn);
   - the cash in the drawers and the safe;
   - the stock on the shelves at cost.

   For the stock, the page suggests the amount that makes the books' Stock match the shelf today: the stock value
   at average cost, less what the books already hold. Saving posts one entry, `opening:<day>`, on that day: Bank,
   Cash and Stock against Owner's equity. Saving again posts only the difference; a new day moves the whole entry.
   It needs `accounting.manage` and the password again, like a manual entry.
2. **Equipment you already own.** This links to Fixed assets, with the reminder to choose "The owner's, or owned
   before the books" for where the money came from.
3. **Reconcile the bank once.** This links to Bank reconciliation and shows whether it is done.

Also suggested: entering supplier bills still owed and what customers already owed.

## The till warns before selling expired stock

The till's product list (`app/api/pos/products`, which also feeds the offline catalog) now carries, per product and
option, any expired lot with stock left on the shop's shelf. "Left" is worked out as on Batches & expiry: the
earliest-expiring stock is taken as sold first. Adding such a product shows a red notice:

> Check the date: 5 of Smart Organizer on the shelf expired (lot L-12, 2026-11-30). Sell an in-date one; the expired
> lot can be written off in Admin.

It is a warning, not a block, because the cashier may well be holding an in-date pack.

## The last stock changes into the books

- **Spreadsheet imports** that set stock now carry the product's average cost, so the posting run books them.
- **Deleting a product with stock, or removing an option that had stock**, posts the loss at once, inside the same
  transaction (`postInTransaction` in `lib/accounting-sync.ts`). The stock history goes with the stock rows, so the
  posting run would never see it. Documents: `productdel:<id>` and `variantdel:<inventory id>`.

With this, every way stock changes now reaches the books.

## Printable customer invoices

On Customer accounts › a customer › Invoices, **View / print** opens the invoice as an A4 page. It shows:
- the shop's logo, name, address, phone and VAT / MOF number (the same as the till's receipts: Admin › Till ›
  Receipt);
- the customer, date, due date and the customer's order number;
- the lines and the total, what has been paid, and what is still due;
- PAID, PART PAID or VOID when it applies.

From there:
- **Print or save as PDF** uses the browser's print dialog.
- **Email to customer** sends the same page as the email. It is limited to once every 10 minutes per invoice (two
  taps send one email), and each send is logged.
- **WhatsApp** opens a message with the totals, and you attach the saved PDF.

Anything typed (descriptions, notes, names) is shown as text and never run. The page is shown in a sandboxed frame.

## Tests

- `tests/books-setup.test.ts` and `tests/db/books-setup.dbtest.ts` cover the opening entry, corrections, moving the
  day and the refusals.
- `tests/invoice-doc.test.ts` covers the content, statuses, escaping and WhatsApp.
- `tests/db/receivables.dbtest.ts` checks that paid and due follow real payments.
- `tests/stock-control.test.ts` covers the till warning wiring, import costs, and the delete and option-removal
  postings.
- `tests/db/stock-control.dbtest.ts` covers the till's expired-on-shelf lookup (and its absence once written off),
  and a deleted product's stock leaving the books.
