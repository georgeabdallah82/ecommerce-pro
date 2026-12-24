# Printable customer invoices and the customer's private link (December 2026)

Every customer invoice (Admin > Receivables > a customer > an invoice > **View / print**) is one A4 page: the shop's
logo and details (the same as the till's receipts, Admin > Till > Receipt), the customer, the lines, what is paid and
what is still due. One HTML (`lib/invoice-doc.ts`) is used for printing, saving as PDF and the email, so what the
customer gets is what was printed.

## On the invoice screen

- **Print or save as PDF.** Opens the browser's print dialog for the page only.
- **Email to customer.** Shown when the customer has a real email and you have `receivables.manage`. One email per
  invoice every 10 minutes at most; each send is in the audit log (`receivables.invoice_emailed`). The email has a
  "View this invoice online" link.
- **WhatsApp.** Opens WhatsApp with a message carrying the totals and the customer's private link.
- **Copy customer link.** Copies the private link, to paste anywhere else.

## The customer's private link

`https://yallahaul.com/bill/<invoice id>/<view code>`

- The view code is an HMAC of the invoice id with the server's `AUTH_SECRET` (`lib/invoice-access.ts`), so only the
  server can make one, and a code for one invoice opens no other. Same pattern as order links (`lib/order-access.ts`).
- The page is read only: the same A4 invoice, with what is paid and due as of the moment it is opened. A voided invoice
  shows as void.
- A wrong code and an invoice that doesn't exist both answer "Not found".
- The page runs no scripts (`default-src 'none'`), can't be framed, is never stored by a shared cache
  (`private, no-store`), is not listed by search engines (robots.txt and `X-Robots-Tag`), and doesn't pass the link on as
  a referrer.
- It stays open while the store is in maintenance mode, so invoices can be sent before launch.
- `bill` is a reserved handle: no page or blog post can take the address.
- The link is built on `NEXT_PUBLIC_SITE_URL`, or else on the store's own address (admin.yallahaul.com becomes
  yallahaul.com).

**Anyone with the link can see that one invoice** (the customer's name, phone, email and the lines). There is no
per-invoice switch to turn a link off. If a link reaches the wrong person, void the invoice and issue a new one: the old
link then shows a void invoice with nothing due. Changing `AUTH_SECRET` turns every link off at once, and also signs
everyone out, so that is for emergencies only.
