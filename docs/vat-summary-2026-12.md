# VAT on invoices and bills, and the VAT summary (December 2026)

## VAT on what you sell

- **Website and till sales**: as before, tax is worked out at checkout from Admin > Tax and posted to **Tax collected**
  (account 2300).
- **Customer invoices, quotes and repeat invoices**: the form has an optional **VAT %** (for example 11), added to the
  lines. The document shows Subtotal, VAT 11% and Total, and the customer owes the total. A quote or repeat invoice
  passes its VAT on to the invoices it makes. In the books, the VAT goes to Tax collected and only the subtotal is
  sales.

## VAT on what you buy

- **Supplier bills** (Payables > New bill): optional **VAT on this bill**, the amount the supplier charged, added to the
  lines. The supplier is owed the total. In the books, the VAT goes to **VAT to reclaim** (account 1150, new), not to
  costs or stock.
- Bills made automatically when a purchase order is received have no VAT. If the supplier charged VAT on such an order,
  record it with a manual entry (VAT to reclaim / Suppliers to pay).

## The VAT summary

Admin > Finance > Books > **VAT summary**: pick a quarter (the current one and the seven before).

- **VAT collected**: what went to Tax collected, by where it came from (website and till sales, customer invoices),
  less refunds and corrections.
- **VAT paid (to reclaim)**: what went to VAT to reclaim (supplier bills).
- **VAT to pay** = collected − paid. Below zero it shows **VAT to reclaim**.
- **CSV** downloads the same figures for your accountant.

It reads the books, so it always agrees with them. Press **Bring up to date** first so the latest sales, invoices and
bills are in.

## Rules

- VAT is from 0 to 50%, with up to two decimals, rounded to the cent. On a bill it is an amount from 0 up to less than
  the total.
- Once saved, an invoice's, quote's, repeat invoice's or bill's VAT never changes, like its total (database rules,
  migration `vat`). A wrong one is voided or cancelled and entered again.
- Invoices made before this have no VAT, and their whole total stays as sales.
