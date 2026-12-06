# Brand round 2: product page, listing filters, menu, cart and checkout (December 2026)

Follows round 1 (`docs/brand-phase1-2026-12.md`). Same brand rules: red for what you tap or buy, sentence
case, "delivery" not "shipping".

## Product page

- **Plain-text descriptions read like a spec sheet** (`lib/sanitize-html.ts`, `plainTextHtml`):
  - Two or more lines in a row written `Label: value` become a table (`table.pdpSpecs`).
  - Lines starting `- `, `* ` or `•` become a bulleted list.
  - A single `Label: value` line, and any line with a link in it, stay ordinary text.
  - Everything is escaped. Descriptions written in the rich-text editor (HTML) are unchanged.
- **Product information** now shows brand, SKU and weight in the same table style. Empty rows are left out.
- **"Shipping & returns" is now "Delivery and returns"** on the product page and in the product section.
- **Bought together** on the product page only suggests products that are actually related: bought
  together, from the same collection, or similar. It no longer falls back to best sellers
  (`getBoughtTogether(…, { related: true })`).

## Listing filters (`lib/listing-filters.ts`, `components/listing-filters.tsx`)

- **The chips:**
  - price ranges: under $10, $10–25, $25–50, $50 and up;
  - **In stock**;
  - **On sale** (a "was" price above the price, the same rule as the -NN% badge on cards);
  - a **Brand** menu, shown when the products have more than one brand.
- **/shop:** the chips are links and the server filters the whole catalog.
  - They work alongside search, collection, sort and pages (`?brand=`, `?stock=in`, `?deal=1`, `?min=`, `?max=`).
  - Each active filter shows as a removable chip.
  - Sorting keeps the filters.
- **Collection pages:** the same chips filter in place. The count updates and is announced, and an empty result offers "Clear all".

## Menu

- In the category bar, an item with sub-items now **opens its panel on click or tap**.
  - It no longer opens on hover, and it no longer navigates when tapped.
  - The panel's "Shop all {name}" link goes to the item's own page.
- The panel closes with Escape, a click outside, or the next page.
- The phone menu was already tap-to-open and is unchanged.

## Cart and checkout

- **Cart wording:**
  - "Your cart" (it said "Your bag"; the drawer already said "Your cart");
  - "free delivery" and "Delivery shown at checkout";
  - the summary line reads "Delivery".
- **Checkout on phones:** the folded order summary now sits right under the "Checkout" heading.
  - Its toggle shows the total, so the separate total bar is hidden on phones.
  - Before, the summary was at the very bottom, under the form.
  - Desktop is unchanged.

## For the store owner

- To get a specs table, write the description as plain text with `Label: value` lines, for example
  `Material: BPA-free plastic` and `Capacity: 1.5 L`, one per line. Start bullet points with `- `.
- Fill in **Brand** and **Weight** on products: they feed the brand filter and the product information table.
- Set a **Compare-at price** to put a product under "On sale".
- To make a top-menu item open a panel, give it sub-items in Online store › Navigation.
