# UI round (December 2026)

Checked on a local copy of the live store (real theme, products, menu and WhatsApp number). It was checked in English and Arabic, on a computer (1440) and a phone (390).

## Arabic

- **The layout mirrors correctly:**
  - steps run right to left, and the footer, trust row, cards and arrows flip;
  - no page scrolls sideways.
- **The shop-first homepage texts were in English on Arabic pages,** with full stops on the wrong side:
  - the hero line and "Browse categories";
  - "Marked down from their usual price";
  - the three steps and the WhatsApp starting message.
- **They are now in the Arabic dictionary (`lib/i18n-ar.ts`),** so the published layout shows them in Arabic with no theme change.

## One floating bubble on phones

- **Phones:**
  - Only the WhatsApp bubble floats.
  - The shopping assistant's bubble covered product cards and the product page's Add to cart; it now opens from the phone menu ("Shopping assistant", `ASSISTANT_OPEN_EVENT`).
- **Computers:** both bubbles stay. The cookie banner and the notification box now open above the assistant's bubble instead of on top of it.

## Homepage

- **No empty band** between the hero and "Shop by category".
- **Phones:**
  - Four or fewer categories sit side by side as compact tiles (picture above name). The strip shrank from a full-width card per category to one short row, and nothing is out of sight.
  - The hero is at most 400 px tall.
- **Empty categories are left out** of the phone menu and the "All categories" panel too, as the homepage strip already did.
- **The speed-lines mark** stays on the first section heading of a page only.

## Cards and cart drawer

- **The line under each card's price** ("Cash on delivery") is now off by default (`lib/theme-defaults.ts`).
  - **Store owner:** if your store saved it, it still shows. Empty "Line under the price" in Theme editor › Theme settings › Product card text to remove it.
- **"Goes well with your cart" in the cart drawer:**
  - the same solid red Add button as the cards;
  - names keep two lines, so the buttons line up;
  - grey placeholder cards hold its place while it loads (it appeared out of nothing).
  - It is the only product row that loads in the browser; the homepage rows come with the page.

## Product page

- **Checked, no change needed:**
  - "Add to cart" is already the one solid button, with "Buy now" and "Order on WhatsApp" as outlines.
  - Phones already have a sticky price and Add to cart bar.
- **The only problem was the assistant's bubble over Add to cart on phones,** fixed above.
