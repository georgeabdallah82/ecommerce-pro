# Customer price lists (December 2026)

Special prices for chosen customers, or for every customer with a tag: wholesale buyers, resellers, staff. The
POS uses them as soon as the customer is on the sale, and invoices and quotes use them when you add a product.

## Setting one up

Admin > Customers > **Price lists** > New price list.

- **Name**, and optionally **% off everything else**: products without a price of their own on the list get this
  much off their usual price, rounded to the cent.
- **Also every customer tagged …** (optional): everyone with that customer tag gets the list.
- **On / off**: a list that is off prices nothing.
- On the list's page: **Add a product** sets its price for this list, for the whole product or one option. Prices can
  be changed or removed in the table, which shows the usual price and how much off it is.
- **Chosen customers**: add a customer by name, email or phone. A customer has at most one list of their own, so
  choosing them here moves them from any other list.

## Which price a customer pays

1. The list chosen for them by hand (while it is on), else an active list given to one of their tags. With
   several tag lists, the first by name, so the answer never changes by chance.
2. On that list: a price set for the exact option, else for the whole product, else the list's percentage off,
   else the usual price. A price of 0 is a real price (free for that customer).

## Where it applies

- **POS.** Choose the customer (F1) and the cart is re-priced at once: "Prices from the <list> list: …". Their
  card says "prices: <list>". Items added afterwards get their price too, and taking the customer off goes back to
  the usual prices. The server prices every cart and sale, so what is charged is always the customer's price.
  A price changed by hand at the POS must still be lower than the customer's price, with a reason and the usual
  approval.
- **Invoices, quotes, repeat invoices.** "Add a product" in the dialog finds a product and fills the line at this
  customer's price (or the usual price before a customer is chosen), and says which list it came from. Lines can
  still be typed by hand.
- The online store is unchanged: it always shows the usual prices.

Sales, invoices and quotes already made keep their prices when a list changes or is deleted.

## Who can do what

- `priceLists.view`: see the lists. Owner, admins and managers have it.
- `priceLists.manage`: make, change and delete lists, set prices, choose customers. Owner and admins have it;
  it can be given to a custom role (Settings > Staff).
- Every change is in the activity log: `price_list.created`, `price_list.updated`, `price_list.deleted`,
  `price_list.price_set`, `price_list.price_removed`, `price_list.customer_assigned` and
  `price_list.customer_removed`.

## Code

- `prisma/models/price-lists.prisma`; migration `20261226120000_price_lists`. Names are unique, the percentage is
  0 to 90%, prices are 0 or more.
- `lib/price-lists-shared.ts` (the pricing rule), `lib/price-lists.ts` (reads and writes).
- `lib/pos.ts` `priceCart` (lines carry `ownPrice` and `priceList`), `app/api/pos/cart/route.ts`,
  `components/pos-till.tsx`.
- `app/api/admin/price-lists/route.ts`, `GET /api/admin/receivables?products=…&customer=…`.
- `app/admin/price-lists/`, `components/admin-price-lists.tsx`, the product search in `components/admin-receivables.tsx`.
- Tests: `tests/price-lists.test.ts`, `tests/db/price-lists.dbtest.ts`.
