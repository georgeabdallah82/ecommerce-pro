# Quotes that become invoices (December 2026)

A quote is a price you offer a customer. They accept it from its private link and it becomes an invoice. Until then
they owe nothing, and a quote never reaches the books.

## Making and sending one

Admin > Finance > Customer accounts > **Quotes** > **New quote**: the customer, the lines, an optional note and their
reference, and **Valid until** (empty: 14 days from the quote date).

On the quote's page:
- **Print or save as PDF**;
- **Copy customer link**, **Email to customer** (at most once every 10 minutes, logged) or **WhatsApp**. Each carries
  the link `https://yallahaul.com/quote/<quote>/<code>`;
- **Turn into invoice**, for a customer who said yes by phone. This works even after the quote has expired;
- **Cancel quote**, with a reason. The link then shows it as cancelled.

## What the customer sees

The quote on one A4 page, with **Accept quote** and **Decline this quote** (with an optional reason) while it is open.

- **Accept**: the invoice is made at once, dated that day and due by the customer's payment terms, with the same lines.
  Its reference is the quote number. The customer lands on the invoice's own link, where they can pay by card when
  that is set up (docs/invoice-online-payment-2026-12.md).
- **Decline**: the quote is marked declined, with their reason.
- After the last day the quote shows **EXPIRED** and can no longer be accepted from the link.
- The page runs no scripts. Its two buttons are plain forms that post back to the same link, rate limited.
- A wrong code shows "not found".

## Rules

- Accepting makes the invoice and marks the quote accepted in one transaction, under a lock on the quote. Two presses,
  or the customer and staff at the same moment, make one invoice (its clientRef is `quote:<id>`).
- A declined or cancelled quote can't be accepted. An accepted one answers with the same invoice.
- Nothing is deleted. Lines and amounts never change, and once a quote is answered its answer is final (database
  triggers, migration `customer_quotes`).
- The activity log has `receivables.quote_created`, `_accepted` (by customer or staff), `_declined`, `_cancelled`,
  `_emailed`, plus the invoice's own `receivables.invoice_created`, which names the quote.
- `/quote/` is open during maintenance mode, not indexed by search engines, and `quote` is a reserved handle.
