# Store refresh (December 2026)

The Home, Product and Cart look approved on the design canvas ("Store" page), and a trim of styles nothing used.

## What changed for shoppers

All of it lives in `app/storefront-refresh.css`, loaded last in `app/layout.tsx`, plus three small markup changes.
The theme settings still decide what is shown; this only changes how it looks.

**Home**
- On computers (1024 px and wider), a full-width hero slider followed straight away by an offer banners section
  with one or two tiles now shares a row with it: the banner on the left with round corners, the tiles stacked on
  the right. Done in CSS with `:has()`, so no theme data changed; any other order, more than two tiles, phones and
  browsers without `:has()` keep the stacked layout. In Arabic the row mirrors (tiles on the left); the gap between
  banner and tiles uses `padding-inline-start`, so it sits between them in both directions.
- On phones the banner is a rounded card inside the page margins.
- Sections under the banner (all CSS, same theme data):
  - Headings: ink, one size (24 px phone, 28 px computer), no coloured bars in front; "Shop all" is an ink
    underlined link instead of red.
  - Departments ("Shop by category"): round pictures with the name under them on the page background, a row that
    scrolls sideways when there are many; no cream band and no cards. Hover/focus: a dark ring.
  - Deals switch: a light track with the chosen tab as a dark pill (it was red). Rail arrows round and white;
    "#1" rank badges small dark pills.
  - Spotlight (a collection's banner beside its products): rounder banner, white label and "Shop now" pill,
    quiet "Shop all" tile.
  - Product photos on cards: white tile with a hairline border (suits white-background photos).
  - Store promises: one white card, each promise with a soft red icon tile; two per row on phones.
  - The same gap between every section (36 px phone, 56 px computer).

**Product cards** (Home, collections, search, suggestions)
- The photo sits on a soft tile with round corners and no frame.
- "Add to cart" is outlined in ink and fills dark on hover or tap ("Added" stays green). It used to be solid red on
  every card.

**Product page**
- The price is in ink; a sale shows "Save $20.00" in a red pill (`components/aliexpress-product.tsx`), next to the
  crossed-out price.
- Low stock ("Only 3 left") reads red, with a red dot (it was amber).
- On computers the thumbnails run down the left side of the main photo.
- "Add to cart" is the big red button; "Buy now" is outlined. The price in the phone's bottom bar is ink.

**Cart**
- The free delivery note is a white card with a green bar that fills as the order grows
  (`components/aliexpress-cart.tsx`, using `freeDeliveryProgress().progress` from `lib/free-delivery-shared.ts`).

## The trim

About 80 KB of rules were removed from the stylesheets every page loads: rules whose every selector names a class
that no source file uses. Most of it (58 KB in `app/globals.css`) was the retired theme editor (`themeCanvas`, `ts*`,
`pv*`); the rest was in `storefront-legacy.css` (22 KB) and a few small leftovers.

Measured locally on a phone (Pixel 7), every store page:

| | Before | After |
| --- | --- | --- |
| Styles, uncompressed | 501 KB | 422 KB |
| Styles, gzip | 89 KB | 76 KB |
| Scripts | 824–864 KB | 721–762 KB (see below) |

To make sure nothing moved, 33 pages (13 store pages on a computer and on a phone, 7 admin pages) were screenshotted
with and without the trim on the same build and compared pixel by pixel: all identical.

What was looked at and left alone:
- The 111 `adminShell` mentions in `storefront-legacy.css` are shopper rules written as "everywhere except the admin"
  (`body:not(:has(.adminShell))`), not admin styles, so there was nothing to move out.
- The chat assistant keeps a live connection so a staff reply shows even while it is closed; loading it later would
  change that, so it still loads with the page.
- Merging the storefront stylesheets by hand would not make pages lighter: the build already bundles them into a
  few files (six requests on Home, including the theme fallback).

## Scripts: the Arabic dictionary

The third-largest script every shopper downloaded (104 KB, 31 KB gzip) was the whole Arabic dictionary
(`lib/i18n-ar.ts`), pulled in by the language provider even on English pages.

- `lib/i18n-shared.ts` holds everything in `lib/i18n.ts` that does not need the dictionary, plus
  `translateWith(dict, lang, text, vars)`. Browser code imports it; server code keeps importing `lib/i18n.ts`
  (same API as before: `translate`, `translator`, `localize`).
- `app/layout.tsx` passes the dictionary to `LangProvider` (`dict`) only when the page is in Arabic. The theme
  editor's preview frame (admin) does the same for its Arabic preview.
- English store pages: scripts 824 KB → 721 KB (Home), 864 → 762 KB (Product), 832 → 730 KB (Cart).
- Arabic pages (Arabic is off on the live store today): the dictionary now comes inside the page instead of a
  cached script, about 29 KB gzip on each full page load; moving between pages inside the store does not resend it.
- `tests/storefront-refresh.test.ts` fails if a store component in the browser imports `lib/i18n` again.

## Checked with real photos and in Arabic

- Real photos: 14 products from the store's public product feed (names, prices, photos; no customer data) were loaded
  into a local copy. With white-background photos the cards read as clean white tiles; the soft tile only shows
  around photos with transparent backgrounds. Local data was restored afterwards.
- Arabic: Home, Product and Cart on computer and phone with Arabic switched on locally; the accessibility checks
  (axe, keyboard) pass on the Arabic pages too.
