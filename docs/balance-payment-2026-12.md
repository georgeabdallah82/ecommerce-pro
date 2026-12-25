# Customers pay their whole balance online (December 2026)

Account customers can now pay everything they owe in one go, instead of opening each invoice's link.

## For the customer

**Account > Invoices and quotes** (`/account/invoices`) has a **Pay your balance** box whenever they owe something and
the shop takes card payments (Areeba) or transfers (Settings > Payments > Bank transfer):
- **Pay $X by card**: the bank's secure page for the whole amount they owe when they press it. They come back to the
  same page, which says whether it went through.
- **Paid by transfer? Send the receipt**: the shop's bank details, then a screenshot of the transfer (JPG, PNG or WebP,
  up to 5 MB), and if they like the amount and a note. At most three receipts can wait to be checked at once.

The money goes to their **oldest** charges first, like a payment taken at the counter. If they pay more than they owe,
the rest is their credit.

Only the signed-in customer can do this: there is no new link that someone else could use. The page is in English and
Arabic.

## In the monthly statement email

When the shop takes card payments or transfers, the statement says "Pay all of it, $X, in one go from your account
(sign in first)" with a link to `/account/invoices#pay-balance`. Each invoice's own pay link is still there too.

## For staff

- **Customer accounts** lists balance receipts with the invoice receipts under "Transfer receipts to check", as
  "Customer name: whole balance". The link opens the customer's statement.
- On the customer's statement, **Balance payments from the account page** shows:
  - the receipts: view the picture, then **Approve** with the amount that actually arrived, or **Reject** with a reason;
  - the card attempts: **Ask the bank** checks one again (for example when the customer says they paid but the page
    didn't confirm).
- Approving a receipt records one bank transfer payment on the account and emails the customer a receipt. A paid card
  attempt records one card payment and emails a receipt. Both post to the books like any payment on an account.
- Staff get the same phone alert as an invoice receipt ("Transfer receipt received: Account balance").

## How it's built

- The same records as paying one invoice: `InvoicePayment` (card attempts) and `InvoicePaymentProof` (receipts), with
  no invoice. Migration `20261226150000_balance_payments` only makes the invoice optional and adds an index; nothing
  existing changes.
- A card attempt is settled exactly like an invoice's: from the return link, the gateway's notification, the hourly
  check or a staff "Ask the bank", only when the gateway confirms it captured exactly that amount in that currency. It is
  recorded once, under a lock.
- Code: `lib/balance-payment.ts`, `app/api/account/balance/pay` and `/proof` (signed in, rate limited),
  `app/api/admin/receivables/[userId]/balance-pay` (staff, `receivables.view` to see, `receivables.manage` to act),
  `components/account-balance-pay.tsx`, `components/admin-balance-payments.tsx`.
