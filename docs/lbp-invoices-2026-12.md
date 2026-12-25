# Invoices in Lebanese pounds (December 2026)

A customer invoice can be issued in Lebanese pounds. Lira cash received against it can then be recorded in the
admin and pays it off exactly.

## How it works

- **New invoice.** Tick "In Lebanese pounds, at today's rate of N LBP per USD". The rate in force (POS > Exchange
  rate) is fixed on the invoice for good. The screen sends back the rate it showed you; if the rate changed in the
  meantime, the save is refused so you can check the amounts.
- **What the customer sees** (printed page, PDF, email, their private link): each line's price in pounds, then
  subtotal, VAT, total and amount due in pounds, each with the dollar amount beside it, plus "Amounts in Lebanese
  pounds at N LBP per USD, fixed on <date>". The pounds total is the sum of the subtotal and VAT as shown, so the
  page always adds up. Their account page shows the pounds total under each such invoice.
- **Paying.** On the customer's page in the admin, Record payment > "Cash in Lebanese pounds".
  - For an invoice in pounds, the payment uses that invoice's own fixed rate and pays that invoice first. Taking
    the pounds the invoice shows leaves exactly nothing due: rounding to the pound loses less than half a pound,
    far below one cent.
  - For no particular invoice, it uses today's rate, which the screen confirms.
  - More than the customer owes is refused.
  - Card payments from the invoice link stay in dollars, as before.
- **Repeat invoices.** "Each invoice in Lebanese pounds" uses the rate in force on each invoice's own day. If no
  rate is set by then, that invoice is issued in dollars only.
- With no exchange rate set, the option is not offered and the screen says where to set one.

## What does not change

Balances, statements, reminders, the cash forecast and the books all stay in the store's currency. An invoice
in pounds is booked like any other: its dollar total, with the pounds kept beside it. Lira cash goes to Cash in the
books (like lira at the till). Its pounds and rate are kept on the payment and appear on the statement as
"Paid in pounds, N LBP at R".

## Rules

- The rate on an invoice is 1,000 to 10,000,000 LBP per USD, or none (`CustomerInvoice_lbp_rate`).
- Recording payments needs `receivables.manage`, as before. Each payment is in the audit log with its pounds and rate.

## Code

- `lib/lbp-invoice.ts` (the arithmetic), `lib/invoice-doc.ts` (the page), `lib/invoice-email.ts`.
- `lib/receivables-server.ts`: `lbpRateFor`, `recordLbpPayment`. `lib/repeat-invoices.ts`.
- `GET /api/admin/receivables?rate=1`: the rate in force, for the screens.
- `components/admin-receivables.tsx` (InvoiceDialog), `components/admin-customer-receivable.tsx` (PaymentDialog),
  `app/account/invoices/page.tsx`.
- Migration `20261226110000_lbp_invoices`.
- Tests: `tests/lbp-invoice.test.ts`, `tests/db/lbp-invoices.dbtest.ts`.
