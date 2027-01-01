# Storefront redesign: "The printed neighbourhood store" (January 2027)

The owner asked for a full design and UX transformation of the store (critique and audit first, then phases). Phase 1
(trust and accessibility fixes) is in `docs/storefront-refresh-2026-12.md`. Three directions were prototyped on the
design canvas ("Directions" page); the owner picked **A, the printed neighbourhood store**.

## The direction

Warm paper page, flat stone photo tiles, ink type, thin rules instead of shadows and cards, 8px corners, Bricolage
Grotesque headlines. The store's real facts (cash on delivery, Beirut 2–3 days, other areas 3–5, free delivery over the
store's amount, WhatsApp) are set as type rather than as badges. Red, the theme's primary colour, is kept for the one
main action on a screen and for sale tags; orange appears only as the brand's speed-lines mark.

| Token | Value | Use |
|---|---|---|
| `--yh-paper` | `#f6f4f0` | page, header, panels |
| `--yh-surface` | `#fff` | inputs, search, filter chips |
| `--yh-stone` | `#ece8e1` | photo tiles, wells, hover |
| `--yh-ink` | `#121212` | text, secondary buttons, selected chips and tabs |
| `--yh-muted` | `#5f5a54` | secondary text (6.4:1 on paper, 5.6:1 on stone) |
| `--yh-line` | `#e2ddd5` | rules and borders |
| `--yh-red` | theme primary (`#d7261e`) | the main action, sale |
| `--yh-red-soft` / `--yh-red-text` | `#fde8e7` / `#b81f18` | sale tag (5.6:1) |
| `--yh-signal` | `#ff7a1a` | speed-lines mark only |
| `--yh-r` | `8px` | every corner (6px on small controls inside a field) |
| `--yh-display` | Bricolage Grotesque 800, -0.03em | h1 and h2 |

## Phase 2: the foundation (this change)

`app/storefront-print.css` loads last (after `storefront-refresh.css`) and holds the tokens and the base every page
shares. It points the market layer's variables (`--mk-page`, `--mk-line`, `--mk-radius` …) and the theme's card and
button radii at the tokens, so the older layers follow without being edited.

- Page, header and category bar on paper with one thin rule; no header shadow; header icons flat (stone on hover).
- Search field white with a line border; its button ink instead of red.
- Headlines in Bricolage Grotesque. `marketDisplayFace` now returns Bricolage while the heading font is left at DM Sans
  (the default); another heading font picked in Theme settings › Typography still wins. Bricolage is preloaded with DM
  Sans. (December 2026 to now the default headline was DM Sans ExtraBold, `docs/brand-phase1-2026-12.md`.)
- Photo tiles (cards, product photo, offers, spotlight) stone, 8px, no shadow; photos blend onto the tile.
- Buttons, chips, tabs, inputs, panels: 8px. Main actions (hero "Shop now", Add to cart, checkout) red; Buy now, the
  deals tabs, collection chips, filter Apply and search ink or outlined.
- Trust row and product promise panel: a rule, not a card.

Theme settings that this direction now overrides on the market storefront: card radius, button radius, page background
and border colour. Primary colour, fonts other than the default, and everything the theme shows or hides still apply.

## Checked

Before/after screenshots at 1440 px and iPhone 13 (Home, Product, Cart, Shop); typecheck; unit tests (2288, including
`tests/storefront-print.test.ts`); database tests (319); lint with no new warnings; accessibility script (axe on 18
storefront pages at phone size, keyboard traps) all passing.

## Phase 3: Home

The homepage sections and their content still come from the theme editor (Online store › Theme); the same
`app/storefront-print.css` sets them out the way direction A does. No gradients and no words over shaded photos.

- **Hero slider**: the slide's headline, text and buttons sit on the paper, in ink; the slide's photo is a stone tile
  beside it on computers (under it on phones). The first button stays red; the second is an underlined link. The
  speed-lines mark (three slanted orange strokes) opens the headline; it used to be three flat white bars that read as
  a menu icon. Dots and the pause button sit under the copy in ink; the side arrows are gone (they would sit on the
  words), so slides change by dot, swipe or autoplay. With one or two offer banners, they stay beside the hero.
- **Offer banners and the spotlight banner**: the photo fills a stone tile and the words sit on a small paper label in
  its corner (the dark gradient behind white text is gone). The spotlight's button is ink.
- **Category strip**: square stone tiles (132 × 116 px on computers) with the name under them, instead of circles.
- **Section heads**: no speed-lines bar before every title; "Shop all" is an underlined ink link.
- **Trust strip**: one line of facts between two ink rules, each fact split by a thin line, the icons outlined.
  In direction A this line sits right under the hero. Its place on the page is the owner's: Online store › Theme ›
  move "Trust strip" up under the hero (on the local copy it is at the bottom, above the footer).

Checked: screenshots at 1440 px and iPhone 13; hero photo fills its tile (460 px on computers); typecheck; unit tests
(2291); database tests (319); accessibility script (axe on 18 pages, keyboard traps); Impeccable detector on the home
page at both sizes: only the paper background (the chosen direction) and the cart badge's bounce (advisory, older).

## Phase 4: header, navigation, menus and footer

- **Logo**: a text logo (no logo image uploaded) is set in the headline face with the orange speed-lines mark before
  it. An uploaded logo image is shown as it is.
- **Delivery area**: "Delivering to" in muted text and the area as an underlined ink choice, not a red chip; the pin
  is ink. The cart count keeps its red dot (it is news).
- **Category bar (computers)**: "All categories" is an ink outline that fills when open; the links are plain ink with
  a stone hover and an ink underline on the current one. The departments panel is paper with stone glyph tiles and an
  underlined "See all collections".
- **Phone menu**: a paper drawer, a plain head with an outlined close button, ruled rows, stone tiles, ink icons; no
  blur behind it.
- **Footer**: stays ink; the newsletter button is paper with ink text (red is kept for buying), the payment chips are
  outlined.

## Phase 5: collections, search and the product page

- **Listing titles** (Shop all products, a collection, search results) open with the slanted speed-lines mark; the
  old stacked orange bars read as a menu icon. Section titles on the product page (reviews, questions, "You may also
  like") are plain.
- **Filters**: active filters ("Search: cup ×") are ink outlines, "Clear all" an ink link; price inputs squared.
- **No results**: a ruled panel on paper with an ink icon; "See all products" stays red (it is the way out).
- **Collections index**: flat stone tiles with the collection's photo or glyph, the name, count and description in ink
  under it; no cards, no gradient, no red names. The "CURATED SHOPPING" label above the title is removed (a label
  above a heading says nothing the heading doesn't).
- **Product page**: the price is the largest figure, in the headline face; the title larger. Quantity deals, quantity,
  wishlist and share are outlined on paper. Delivery, cash on delivery, returns and WhatsApp are ruled rows with ink
  line icons and ink links (they were pink circles with red icons in a card). "Frequently bought together" is a
  ruled paper panel with stone pictures, ink ticks and an ink "Add all" button, so the page's one red button is
  Add to cart. Reviews and questions use ink links. The pinned buy bar on phones is paper with a rule.

Checked: screenshots of the product page, shop, search, no results and collections at 1440 px and iPhone 13;
typecheck; unit tests (2296); database tests (319); lint with no new warnings; accessibility script; Impeccable
detector on product, shop and collections at phone size (only the chosen paper background and the older cart badge
bounce).

## Phase 6: cart, cart drawer, checkout and the thank-you page

Style only, plus one label: the flow, fields, totals and order handling are unchanged.

- **Cart page**: the notes above the cart (quantity deal, free gift, flash sale, free delivery) are ruled panels with ink
  icons; the free-delivery bar stays green. Items sit in one ruled panel with stone photo tiles and ink ticks (they
  were red). The order summary is a panel with an ink rule, the estimated total in the headline face, and the red
  button now says **"Checkout · $84.00"** (the estimated total shown above it) instead of "Checkout (1)". Arabic:
  "إتمام الطلب · {total}". The pinned bar on phones is paper with a rule.
- **Cart drawer**: paper, a ruled head, a green free-delivery bar (it was red), stone photo tiles; the "Goes well with
  your cart" buttons are ink outlines, so "Proceed to checkout" is the drawer's one red button.
- **Checkout** (`app/checkout/checkout.module.css`) reads the tokens: panels on paper with a rule, white fields, stone
  wells (the folded summary on phones), the chosen delivery and payment option outlined in ink (it was a pink tint
  with a red border), 8px corners. "Place order · $84.00" stays red, without its glow.
- **Thank-you page** (`app/order/success/success.module.css`): ruled paper panels, the order number on stone.
- The header keeps its rule when the page scrolls instead of a floating shadow.

Checked: screenshots of the drawer, cart, checkout and thank-you page at 1440 px and iPhone 13; real orders placed
through the restyled checkout on the local copy at both sizes (cart button and Place order both showed the same
total, $84.00 and $44.00; each reached "Thank you"); typecheck; unit tests (2298; `tests/ui-round.test.ts` now expects
the drawer's ink "Add" button); database tests (319); lint with no new warnings; accessibility script.

## Next phases

The six phases are done. Left for the owner: move the trust strip under the hero (Online store › Theme), and send real
category photos and a hero photo of the store's own products when ready.
