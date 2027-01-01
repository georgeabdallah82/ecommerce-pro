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

## Next phases

3. Home: the A layout (headline and photo grid hero, facts rule, square category tiles, product rows).
4. Header and navigation: speed-lines logo lockup, category links in the bar, delivery line.
5. Collections and search, then the product page (one red Add to cart with the price, facts as rows).
6. Cart and checkout (ruled summary, red checkout button with the total).
