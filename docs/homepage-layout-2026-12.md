# Shop-first homepage (December 2026)

The live homepage was rebuilt locally with the store's real theme, menu, 14 products and 5 collections, and checked on desktop and phone.

## What was wrong

- **Repeated products:** "Latest Drops" and the "New arrivals" tab under it showed the same products in the same order. Home Goods then repeated three of them.
- **Every button went to `/shop`:** the 3 hero slides (including "Shop tissues"), both offer banners and the "A cleaner home" banner.
- **Empty categories:** Toiletries and Laundry were in "Shop by category" with no products, so a tap led to an empty page.
- **Hidden deals:** the real discounts (-15% to -33%) were off ("Today's deals" disabled).
- **Mismatched photos:** stock photos that don't match the products, e.g. a cleaning spray over tissues and a travel mug.
- **Missing promises:** the delivery promise and how ordering works were not on the page.
- **Two newsletter sign-ups:** a big red block, louder than anything else on the page, plus the footer one.

## What changed in code

- **Rows don't repeat a list shown above** (`components/market-sections.tsx`, `listsShownAbove`).
  - A "New" or "Deals" tab, or a new-arrivals or on-sale row, is left out when an earlier section already shows that list.
  - In the theme editor it shows as hidden, with the reason.
- **Empty categories are left out** of the category strip. Only collections with at least one product on the store are shown.
- **Trust strip items can link** (`url`): a site path, a web, phone or email link, or `whatsapp` for the store's WhatsApp (`components/use-store-whatsapp.ts`).
- **New section, "How ordering works"** (`order_steps`), editable in the theme editor:
  - numbered steps;
  - an "Order on WhatsApp" button that opens the store's WhatsApp with a starting message. It shows only when a number is set.
- **New ready-made layout, "Shop-first homepage"** (`lib/section-presets.ts`, `SHOP_FIRST_HOME`). It replaces the homepage's content sections; the header, announcement bar and footer stay. Top to bottom:
  1. one hero (no autoplay), one "Shop now" button, and the delivery promise;
  2. categories;
  3. Deals (real discounts, shown from 3 products);
  4. New arrivals;
  5. Best sellers (appear after the first sales);
  6. How ordering works;
  7. the promises, with WhatsApp support linked.

## Putting it live (store owner)

1. Admin › Online store › Theme editor › Home page › **Add section** › **Ready-made** › **Shop-first homepage**, then confirm.
2. Check the preview. **Undo** brings the old homepage back. Nothing is live yet.
3. **Publish**.

Then, in the admin:

- **Announcement text:** set it to "Free delivery over $50 · Cash on delivery".
- **Menu:** fix About us (404), Kitchenware (`#`), Tupperware and Cutlery (no link).
- **Categories:** put every product in a category. Laundry and Toiletries show again as soon as they have products.
- **Hero:** your own hero photo instead of the stock kitchen, when you have one.
- **Arabic:** the new sections' text is in English. Add the Arabic in the theme editor's Arabic (ع) view.

Later, as the catalogue grows, add one product row per category: Product row › Source: Collection.
