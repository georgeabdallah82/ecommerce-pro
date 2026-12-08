# Shopping path round (2026-12)

## After Add to cart: a small bar, not the drawer

Adding a product used to open the whole cart drawer, which covered the page on phones after every add.
Now a small bar rises at the bottom for 4.5 seconds: the product photo, "Added to cart", its name,
**View cart** (opens the drawer) and a close button.

- `components/cart-provider.tsx`: `addItem(item, announce = true)` records `lastAdded` instead of opening
  the drawer. Lines added within 0.6 s count as one notice ("3 items added to cart", from Frequently bought
  together). Opening the cart clears it.
- `components/cart-added-bar.tsx` (+ `.module.css`): the bar is rendered by the nav while the drawer is
  closed. It is a `role="status"` live region, and its timer pauses on hover or focus. On desktop it sits
  in the bottom corner. On the product page it sits above the sticky price bar.
- `components/bought-together.tsx`: every line announces itself, so the bar counts them.

## Phones: slim header while scrolling down

The header used to tuck its first row away and keep the search box on screen. It now does the opposite:
while scrolling down it slims to its first row (menu, logo, **search button**, account, cart), and the
search box comes back on scroll up.

- The same scroll handler (`components/store-nav-scroll.tsx`, class `focalNavTucked`) now measures the
  search row (`--mk-tuck-cut`).
- `app/storefront-uplift.css`: the tucked header clips that row (`clip-path`). It does not move or resize,
  so the page below never jumps.
- `app/storefront-brand.css`: the tucked header shows the search button, which opens the search sheet.
- Product pages and checkout already have a one-row header. Focus inside the header (typing a search)
  keeps it full.

## Tests

`tests/shopping-path.test.ts`; `tests/storefront-uplift.test.ts` updated.

## Fixes from the shopping-path audit

**After the order**
- Arabic shoppers stay on Arabic addresses. Checkout goes to `/ar/order/success` and order lookup goes to
  `/ar/account/orders/…`; before, both dropped `/ar` and showed English. "Order again", "Refill" and "Buy now"
  also keep the language (`localePath`).
- The order page says "Delivery", not "Shipping". Dates read "8 Dec 2026, 11:20". The order number sits
  right in Arabic (`<bdi>`).
- The WhatsApp button is gone from the order confirmation, which has its own "Send my order on WhatsApp"
  button. Elsewhere it also keeps clear of the price lines of a summary (`.summaryLine`, `[data-wa-clear]`
  in `components/market-chrome.tsx`).

**Cart**
- One heading line, "Your cart · 2 items", replaces the eyebrow, the question, the sentence and the pill.
- Free-delivery note: cream with ink text while there is more to add, green once delivery is free. Before,
  it was dark text on the theme's dark red.
- Select all shows only with two lines or more, in a quieter row.
- The drawer's item count is ink on light grey (before: red on dark red).

**Shop and collection pages on phones**
- /shop has one row, **Filter** and **Sort** side by side. Filter opens a sheet from the bottom with:
  - the price chips, In stock, On sale and the brand;
  - a price range;
  - **Clear all** and **Show N products**.
- The sheet stays open while chips are picked. The first product moved from 535 px to 399 px.
- Collection pages: no "COLLECTION" label, a smaller title and a tighter toolbar. The first product moved
  from 448 px to 371 px.

**Product page**
- Frequently bought together: "This item" has a solid ink tick. It looked like a broken, disabled checkbox.
- The photo count and swiping cover every photo ("1 / 9"; it stopped at 8), and every thumbnail shows.
- The breadcrumb stays on one line; a long product name ends in "…".
