# Shop stock apart from online stock (till round 4, December 2026)

The POS and the website can sell from separate stock. Admin › POS › Setup › **Shop stock** picks one location as the
shop, or leaves them sharing every row (the default, and how it worked before).

## What changes when a shop location is chosen

| Who | Sells from | Code |
|---|---|---|
| POS: product tiles, scan, the sale itself | Only the shop location's rows | `stockView(product, shopLocationId)` (lib/pos-stock.ts), `reserveStock(…, 'shop')` (lib/pos.ts) |
| POS return of sellable items | Back onto the shop's row (made if the shop had none for that item) | lib/pos-returns.ts |
| Website: checkout, cart check, product page, cards, feed, assistant, back-in-stock, order again, free gift | Every row except the shop's (rows with no location included) | `sellingRows(…, 'online', shopLocationId)` (lib/shop-stock.ts), lib/card-stock.ts |
| Staff-made orders, draft orders, order edits | Same as the website | `reserveStock` default channel `'online'`, `releaseReservedQuantity` |
| Admin return | Where the order was sold: a POS sale back to the shop, any other order to the website's stock | `restockReturnEntries(…, channel)` (lib/returns.ts) |
| Admin inventory, reports, the public `/api/v1/products` | Unchanged: they show every location | |

Stock moves between the shop and the warehouse with **Inventory › Transfers** (unchanged).

## The rule for options

Whether an option sells from rows of its own or from the product's shared rows is decided on **all** its rows first;
only then are the rows narrowed to the shop or the website. An option whose own rows are all at the warehouse is out
of stock at the shop: it is never sold from the product's shared rows there instead.

## Setting

- Key `pos.shopLocationId` (lib/shop-stock-key.ts): a StoreLocation id, or empty for shared. A key naming a location
  that no longer exists counts as shared.
- Taking stock (reservations, returns) reads it fresh inside the transaction. Page reads reuse it for 30 seconds, so
  after a change product pages follow within that time; checkout and the POS sale are exact at once.

## Owner steps

1. Operations › Locations: the shop and the warehouse each exist as a location.
2. Inventory › Transfers: move what the shop should hold into the shop location.
3. Admin › POS › Setup › Shop stock: choose the shop. The card shows how much each location holds.

## Tests

- `tests/shop-stock.test.ts`: the row rules, POS tile and website card counts, and that every online reader and the
  POS use them.
- `tests/db/shop-stock.dbtest.ts` (real PostgreSQL): the setting read (in a rolled-back transaction), a POS sale takes
  only the shop's units, the website never reserves them, the option rule, POS and admin returns go back to the right
  side. The shop location is set for that test process only (`setShopLocationForTests`), so the other test files,
  which run at the same time, are not affected.
- Checked on the local Cloudflare runtime: with the Hamra shop chosen in Admin › POS › Setup, the POS showed 3
  Essential Starter Kits and the website's cart check 20 (23 shared before).
