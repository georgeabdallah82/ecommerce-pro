# Credit notes (December 2026)

A credit note takes part or all of an invoice back: a price corrected, goods returned, a goodwill discount. Unlike
voiding, it works after the customer has paid, and it can be for part of the invoice.

## Making one

On the invoice (Customer accounts > a customer > an invoice > View / print), **Credit notes** > **Credit note**:
- **What is credited**: lines with an amount each. The invoice's own VAT rate is added, so a credit note on an invoice
  with 11% VAT takes 11% back too.
- **Why**: required, printed on the credit note.
- **The money**:
  - **Keep it as credit off what they owe** (the default): it comes off this invoice first, then their oldest charges.
    If it is more than they owe, the rest is credit on their account.
  - **Given back now** in cash, by bank transfer or to their card: up to the credit they have once the note is counted.
    Leave the amount empty for all of it. With nothing to give back (they still owe more), it is refused.
- Like a write-off, it asks you to confirm it is you (password or 2-step code) when you haven't signed in lately.

The total is at most what is left to credit on the invoice (its total less earlier credit notes). A voided invoice
can't be credited. An invoice with a credit note can't be voided; credit the rest instead.

Each credit note is numbered CN-00001 and has its own printable A4 page (the link on the invoice). The invoice itself
then shows **Credited** apart from **Paid**.

## In the account and the books

- The customer's statement shows a **Credit note** entry, and **Money given back** when money was paid out.
- Books (documentKey `creditnote:<id>`): sales, and Tax collected for the VAT, are taken back; Customers who owe goes
  down. Money given back (`acctpayout:<id>`) comes out of Cash, Bank or Card payments to receive.
- The VAT summary shows credit notes as their own line under VAT collected (a negative amount).

## Rules

- Saved in one transaction under the customer's lock, with its account entries and an activity log entry
  (`receivables.credit_note_created`). A retried save makes one.
- Never changed or deleted, and never dated in a month whose books are closed (database rules, migration
  `credit_notes`). A wrong credit note is answered by a new invoice for the difference.
