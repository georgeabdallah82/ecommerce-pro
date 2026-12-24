# Paying an invoice by card from its link, and controlling the link (December 2026)

## For the customer

The invoice link (`/bill/<invoice>/<code>`, see docs/customer-invoices-print-2026-12.md) shows a **Pay … by card**
button above the invoice when all of these hold:

- the card gateway (Areeba) is set up in Settings > Payments;
- the link is on and not past its last day;
- the invoice isn't voided and something is still owed on it.

The button opens `/bill/<invoice>/<code>/pay`, which shows what is owed now and opens the bank's secure card page. The
customer then comes back to their invoice, which says whether the payment went through. They get a "Payment received"
email when they have an email address.

## How a payment is recorded

- Each "Pay" is one attempt (`InvoicePayment`), saved before the bank is asked for a session. The bank's order id is
  the attempt's own reference, `INVPAY-` and 12 letters and digits, never an order number.
- An attempt is **paid** only when the bank says it captured exactly that amount, in that currency. Four things can
  ask the bank: the customer's return, the bank's notification, an hourly check of attempts still waiting
  (`/api/internal/invoice-payments`), and staff pressing **Check with the bank**.
- Paid: one PAYMENT entry on the customer's account (method Card), tied to the invoice. It pays that invoice first,
  even when older invoices are open, then the oldest. The books post it like any card payment on an account (debit Card
  clearing, credit Receivable). It is recorded once, however many times the bank is asked.
- Captured a different amount or currency: **Needs checking** on the invoice screen and in the activity log. Nothing is
  recorded on the account until staff sort it out with the bank.
- Paid after the invoice was voided, or paid twice: the money is still recorded, as credit on the customer's account,
  and the activity log (`receivables.paid_online`) says how much was over. Refund it or keep it as credit.
- An invoice that has been paid towards can no longer be voided (as before).
- The database keeps the rules too: a paid attempt stays paid with its amount, nothing is deleted.

## For staff: the link's controls

On the invoice screen (Customer accounts > a customer > an invoice > View / print), under **Customer link**:

- **Turn off / Turn on.** Off, the link shows "This link is no longer active" and can't be paid from.
- **Last day.** The link works until the end of that day (UTC), then shows "no longer active". Leave it empty for no end.
- **New link.** The old link stops working at once, and the new one is on with no last day. Use this when a link
  reached the wrong person, then send the customer the new one.
- **Card payments from the link.** Each attempt, its reference, amount and status, with **Check with the bank** for
  ones still waiting or needing checking.

"Copy customer link", the WhatsApp message and the email include the link only while it is on.

Everything is in the activity log: `receivables.invoice_link_set`, `receivables.invoice_link_renewed`,
`receivables.paid_online`, `receivables.online_payment_review`, `receivables.online_payment_checked`.

## Notes

- Paying works while the store is in maintenance mode (the link and `/api/payments` stay open).
- The invoice copy itself still runs no scripts. Only the pay page loads the bank's script, under the store's normal
  security policy.
- Two "Pay" presses on two phones at the same moment could each take the full amount. The second is then credit and is
  logged as overpaid. Before a new attempt starts, earlier attempts still waiting are checked with the bank first.
