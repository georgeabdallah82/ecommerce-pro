# Till phase 3: receipts (December 2026)

Part of docs/pos-hardening-2026-12.md. One receipt, built from the sale exactly as it was recorded (items, prices,
payments and the rate the sale used), shown and sent in every form below. Reading, printing or sending a receipt
never writes to the sale.

## At the till

- After a sale: **Receipt: print, email or WhatsApp**. At any time: **Receipts** in the header, then type the receipt
  number.
- **Print** on 80 mm or 58 mm thermal paper, or A4. The paper is chosen per print; the shop's usual paper is set in
  Admin › Till.
  - The page is as wide as the paper and exactly as long as the receipt, measured just before printing. "80mm auto"
    isn't valid CSS, and browsers fall back to Letter.
  - Only the receipt prints, on one page.
  - Every print after the first is marked **COPY · reprinted receipt**, and each print is in the activity log
    (`pos.receipt_printed`, with copy or not).
- **Email** to the address the customer gives (prefilled from the sale's customer details, which stay in memory only).
  At most 30 an hour per cashier. If email isn't set up for the store, or the mail service refuses, the cashier is told.
  It is never reported as sent when it wasn't.
- **WhatsApp:** opens the shop's own WhatsApp (`wa.me`) to the customer's number with the receipt as text and the
  customer's link. No WhatsApp Business template or credentials are needed.
- **Customer link:** `/receipt/<id>?t=<view code>`, the same signed code the order pages use. It opens for that code,
  the signed-in customer, or staff. Anyone else, or a changed number or code, gets "not found". **Print or save as
  PDF** uses the browser's print, which saves a PDF.

## What a receipt shows

- **Store:** business name, address, phone and the **VAT / Ministry of Finance number**. Each comes from Admin › Till ›
  Receipt, and empty fields use the store's own details.
- **Optional texts:** a line under the store details, a returns policy and the thank-you line.
- **The sale:** receipt number, date and time (store timezone), cashier and register.
- **Customer:** name and a **masked** phone ("+961 •• ••• 456"), if given. Never the email.
- **Items:** name, SKU (optional), quantity, unit price (A4, or under the name on thermal paper) and line total.
- **Totals:** subtotal, discount, total, and the total in LBP at the sale's own rate (optional).
- **Payment:** each method (cash USD, cash LBP with the pounds, card, transfer), dollars and pounds received, change
  (in its currency), and the rate.
- **Marks:** COPY on reprints, and REFUNDED once refunds exist (Phase 4).

What a receipt must show by law in Lebanon is to be confirmed by the owner's accountant. Any missing detail is a
setting, not code.

## Admin › Till › Receipt

- All the fields above, the usual paper, and "show SKU" and "show total in LBP".
- A live preview with a sample sale shows the receipt on the chosen paper as you type.
- Owner only (settings.manage).

## Code

| | |
|---|---|
| `lib/pos-receipt.ts` | builds the receipt from a till order; settings; text and email versions (HTML escaped); the customer link |
| `lib/pos-receipt-shared.ts` | setting keys and types, with no server code, for browser components |
| `components/pos-receipt.tsx` | the receipt (80 mm, 58 mm, A4) |
| `components/receipt-page-size.tsx` | the printed page size |
| `components/pos-receipt-dialog.tsx` | the till's receipt panel |
| `app/receipt/[id]` | the customer's page |
| `GET /api/pos/receipt?number=` | the receipt and how often it was printed (`pos.sell`, till sales only) |
| `POST /api/pos/receipt` | `{ action: "printed" }` records a print |
| `POST /api/pos/receipt/send` | emails it |

No database change.

## Tested

- **Unit tests:** `tests/pos-receipt.test.ts`, 9 tests:
  - masking;
  - the text copy;
  - email escaping (an `<img onerror>` product name);
  - printing never writes to the sale;
  - till sales only, never the email;
  - the customer page's access rule;
  - the email limit and honest failures;
  - paper sizes and print-alone;
  - no browser component imports the server-side till modules.
- **Real PostgreSQL:** `tests/db/pos-receipts.dbtest.ts`, 4 tests:
  - the receipt of a $10 + 900,000 LBP sale;
  - a newer rate doesn't change it;
  - the link's code is this sale's only;
  - an online order has none;
  - building receipts changes nothing.
- **Browser, on the built Worker:** all checks pass:
  - the owner sets the VAT number, footer and policy (live preview), then a sale's receipt shows every field;
  - masked phone, no email;
  - print, then a reprint marked COPY, both logged, with no new order;
  - 58 mm and 80 mm widths;
  - A4 price column;
  - email not set up and the cashier told so;
  - the WhatsApp link to 96170123456;
  - find by number, and an online number refused;
  - the customer link opens without signing in, and 404s without or with a wrong code;
  - axe clean on the panel, the admin page and the customer page;
  - the PDF is one 80 mm page.
- **Build:** the production build caught the admin form importing server code. That is fixed and now guarded by a test.
