# Brand round 3: dated delivery promise and "Order again" (December 2026)

Follows rounds 1 and 2 (`docs/brand-phase1-2026-12.md`, `docs/brand-round2-2026-12.md`). This is the
audit roadmap's "Later · with order data" group.

## Dated delivery promise (`lib/delivery-dates.ts`, `components/use-arrival.ts`)

The delivery time for each area (Settings › Delivery areas, for example `Beirut | 2–3 days`) now shows as dates.

- **Where:** the product page ("Delivery to Beirut · Arrives Tue 8 – Wed 9 Dec") and checkout (under the area, and on the delivery option).
- **What it reads:**
  - day ranges: `2–3 days`, `3-5 days`, `2 to 3 business days`, `3 days`, Arabic digits;
  - words: `Tomorrow`, `Same day`;
  - hours: `24–48 hours` (rounded up to whole days);
  - a leading "Within" is ignored.
  - Anything else ("Next week") shows as written, as before.
- **How days are counted:** from tomorrow, Monday to Saturday. Sundays are skipped because couriers don't deliver.
  - There is no order cut-off time yet. An order on Monday evening for "2–3 days" shows Wed–Thu.
- **Where it's worked out:** in the shopper's browser, from today's date. Store pages are cached, so a date in the page itself would go stale.

## "Order again" on the homepage (`components/home-order-again.tsx`, `GET /api/account/buy-again`)

- **Who sees it:** a signed-in shopper who has ordered before. Guests and first-time shoppers see an unchanged homepage.
- **What it shows:** a row at the top of the page with their recent products, at today's price and stock. It is the same list as "Buy again" on the account page (`lib/order-again.ts`).
- **Each product:** one tap on the outlined Add button puts it in the cart.
- **The API:** answers only for the signed-in user, is never cached, and returns 401 for guests.

## Already in place (checked, no change needed)

- **Best sellers rank by real sales:** paid orders, plus cash-on-delivery orders once delivered (`lib/product-stats.ts`). Until four products have sales, the section shows new arrivals, or hides if set to.
- **Ratings on cards:** stars and a review count show once a product has approved reviews.
- The default heading is now sentence case: "Best sellers".

## Not in this round

- **Bundles, quantity deals and rewards:** these features exist, so they are store content to set up when stock allows (Admin › Discounts, Selling).
