# The POS sale screen as an invoice (December 2026)

The owner asked for the POS sale screen to look like the ERP the team uses at work (an invoice table, action tiles
with function keys), while keeping the product tiles on screen so cashiers can still tap to add. Nothing the POS
did before was removed; everything moved onto the new layout. No server or database change.

## Layout

| Area | What is there |
|---|---|
| Top strip | Register · Employee · Invoice (new, and the last invoice number once a sale is done) · Date |
| Left | The product tiles, as before (tap to add; out of stock greyed). **Item selection** hides or shows them. |
| Middle | **Barcode / Name** switch and the search box; the invoice as a table: #, Product, Barcode, Qty. (− / typed / +), Unit price, Disc.% (tap to change the price, as before), Total, remove. Under it, the status line (available qty., price, item) for the selected line. |
| Bottom | Held sales (Ctrl+H, with the count) · My sales today (Ctrl+I) · Receipts (Ctrl+O) · Price check (Ctrl+P); totals: Total qty., Subtotal, Discount (%, code), Exchange credit, Total (LBP), Total (USD) |
| Right | Customer (F1) · the customer's card (name, credit, coins, what they owe) · Discount (F3) · Exchange (F4) · Return (F5) · Lookup (F6); Charge (F7) · Payments (F8, a customer paying their account) · Hold sale (F9) · Comment (F10) · More actions (F11) |

**More actions (F11):** My sales, Find a receipt, Take an account payment, Cash in or out, Step away, Clear this sale,
End shift. (These were the header's Receipts/Returns/Shift buttons, which are gone from the header.)

## Search: Barcode or Name

- **Barcode** (the default): what is typed or scanned is a code; Enter adds the exact product. A scanner works as before,
  also with no box focused. A name typed here is not added; the message says to press F6.
- **Name** (F6, or Lookup): the tiles show matching products; choose with ↓ ↑ and Enter, or tap one.

## Keys

F1 Customer · F2 back to the search box · F3 Discount · F4 Exchange · F5 Return · F6 Name search · F7 Charge ·
F8 Payments · F9 Hold · F10 Comment · F11 More actions · Ctrl+H Held sales · Ctrl+I My sales · Ctrl+O Receipts ·
Ctrl+P Price check · Escape closes the open panel.

- The POS takes these keys from the browser while it is open (reload, history, open file, print). **F5 never reloads
  the POS**, so a sale in progress is not interrupted. A key does nothing while a panel, the payment or a dialog is open.
- F11 may still switch the browser to full screen on some computers; the More actions tile works everywhere.

## Unchanged rules

Charge stays disabled until the cart is checked and says when a manager must approve a discount or price; discounts
above the limit, price changes, returns, exchanges, coupons, coins, on-account sales and held sales work as before.
Held sales still keep only the items and discount (never the customer or the comment). Price check only reads.

## Sizes

- Wide screens (1500px and up): three columns, the whole sale fits the screen; the table, tiles and actions scroll inside.
- 1180–1500px: narrower side columns; the Barcode column and the bottom tiles' key labels are hidden (the keys still work).
- Tablets: the product tiles above the invoice. Phones: one column; Unit price is hidden in the table (it is in the
  status line), Disc.% and Total stay.
- Light and dark, as each staff member's Appearance.

## Tests

- `tests/pos.test.ts`: the table and its columns, the tiles kept, the keys, F5, keys off while a panel is open, Charge's
  rules and wording, Price check never adds.
- Browser (36 checks): the strip, the columns, Barcode and Name search, a tile, Item selection, the totals in LBP and
  USD, every key and panel, hold and recall, a sale paid with F7 and its comment, light, dark and phone, axe.
- The 15 earlier POS walkthroughs were updated to the new places of the buttons and all pass.
