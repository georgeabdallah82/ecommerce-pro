# Homepage polish (December 2026)

These fixes follow the store owner's review of the published shop-first homepage (`docs/homepage-layout-2026-12.md`). They were checked on a local copy of the live store, with its real theme, products and WhatsApp number, at desktop (1440) and phone (390) widths.

## Product cards (`app/storefront-brand.css`)

- **Add to cart now lines up across a row.** Before, it sat higher on cards with a one-line name.
  - Every card in a row is the same height.
  - Names keep two lines of space.
  - The delivery note and the button are pinned to the bottom of the card.
  - Measured: all buttons in each row at the same height (3 of 3 and 12 of 12), on both widths.
- **A real buy button,** on every screen size. Before, the round 1 white button with a red outline read as a wall of boxes.
  - Solid brand red with a bag icon and a soft red glow.
  - On hover, it lifts slightly, turns darker red and the bag nudges.
  - It presses in on tap.
  - When added, it turns green with a tick and pops once.
  - Motion is off for shoppers who set their device to reduce motion.
  - This replaces the round 1 phone rule.

## How ordering works (`components/market-sections.tsx`, `OrderSteps`)

- **One cream panel** instead of three white boxes with a loose button under them.
- **On computers:** the heading is top left with the WhatsApp button top right, and the three steps sit in a row joined by a dotted line through the numbers.
- **On phones:** the steps are stacked with the line running down, and the button sits under them, full width.
- **The button is solid delivery green with white text** (contrast 5:1), 48 px tall.

## Trust strip ("Cash on delivery" row)

- **One equal column per item.** It was fixed at four columns, so three items left a hole on the right. Columns are divided by hairlines.
- **On phones:** one item per row, with the icon beside the text. An older phone rule had put the icon on a line of its own.
- **Hover effects only with a mouse.** The WhatsApp item stayed pink after a tap on touch screens.

## Footer (`components/footer.tsx`)

- **No separate red "Need help with your order?" band.** Its WhatsApp link and number moved into a contact block in the footer's brand column:
  - a WhatsApp button and the number written out (+961 79 137 663);
  - the store email, when set;
  - the delivery promise.
- **The middle column is now "Help":** Track your order, Delivery and returns, My account, Cart. It was "Account".
- **Calmer look:**
  - white sentence-case headings, where orange on black competed with everything;
  - muted links that brighten on hover;
  - the email box joined to its Subscribe button, with a wider column so the placeholder isn't cut off;
  - a tidy bottom row.
- **Phones:** links keep 44 px tap targets.
