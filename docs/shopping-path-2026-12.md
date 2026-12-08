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
