# Barcodes for the shop (December 2026, Phase 6)

Built on what was already there: the **Barcode stickers** page (Admin › Inventory › Stock count › Barcode stickers),
which prints Code 128 stickers on A4 sheets or a label printer, and the till and Stock count, which find a product by
its barcode or SKU.

## What changed

| What | How |
|---|---|
| **Shop barcodes** | On Barcode stickers, **Give shop barcodes to N without one** (needs "Manage products"). Each product or option with no barcode gets an EAN-13 from the **in-store range** (`200…`, e.g. `2000000000015`): numbers kept for use inside one shop, so they never clash with a maker's barcode on a box. Barcodes already set are never changed. One transaction: all the codes, or none |
| **Never the same code twice** | The next number follows the highest shop code already used, steps over any code typed in as a SKU, and the database's unique barcode index refuses a repeat when two people do it at once (the batch is then tried again) |
| **One code, one item** | Saving a product now also refuses a barcode that is already another product's barcode or SKU, or another product's option barcode or SKU. The till and Stock count look codes up among options first, then products, so such a clash used to ring up the wrong item silently. Only codes the save changes are checked, so an old clash never blocks an unrelated edit |
| **Typing mistakes** | Retail barcodes (EAN-13, UPC-A, EAN-8, GTIN-14) end with a check digit. The stickers page warns when a barcode's last digit does not match the others: it was almost certainly typed wrong |
| **Label printers** | Two more roll sizes: 40 × 30 mm and 58 × 40 mm, besides 50 × 30 mm and the A4 sheets |

Scanning a shop barcode at the till adds the item straight away, as with any barcode: exact matches only.

## API

`POST /api/admin/inventory/barcodes` `{ keys: ["<productId>:<variantId or empty>", ...] }` → `{ assigned: [{ productId,
variantId, name, code }], skipped }`. `products.manage`. Logged as `products.barcodes_assigned`.

## Database

No change: products and options already have a unique `barcode`.

## Tests

- `tests/pos-barcodes.test.ts`: check digits on real barcodes, typing-mistake detection, the shop code range, the
  label sizes, and where the checks are made.
- `tests/db/pos-barcodes.dbtest.ts` (real PostgreSQL): codes given only where missing, valid and distinct; two batches
  at the same moment never share a code; a SKU in the range is stepped over; clashes with another product's barcode,
  SKU or option code are refused, the product's own codes are not.

## Depends on the owner

- **The label printer model.** Stickers print through the browser's print window at the size chosen; a thermal label
  printer needs its paper set to the same size, at 100 %. If the printer uses a size not listed, it can be added.
- Shop barcodes only work inside this shop: a product sold to other shops needs a GS1 barcode bought from GS1 Lebanon.
