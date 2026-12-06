# Brand round 1: the store follows the Yalla Haul guidelines (December 2026)

From the store audit (published separately), checked against the Yalla Haul design system. Code changes only; the
content fixes (menu, categories, product names and photos) are the owner's, listed at the end.

## What changed

| Guideline | Before | Now |
|---|---|---|
| Discount badges: haul-orange with ink text | Red with white text | Orange (`--store-accent`) with ink text, everywhere (cards, product page) |
| One main action per screen | Solid red button on every product card on phones | Outlined red card buttons on phones too (desktop already was) |
| One delivery promise | Product page: area time ("Tomorrow"); checkout before an area is picked: the delivery rate's day count ("2 days") | Checkout uses a rate's day count only when the store has no area times at all. New stores start with "Beirut 2–3 days", other areas "3–5 days" |
| Headlines in DM Sans ExtraBold | Bricolage Grotesque whenever the heading font was left at DM Sans | DM Sans; Bricolage only when picked in Theme settings › Typography |
| Arabic in IBM Plex Sans Arabic | The phone's own Arabic font | IBM Plex Sans Arabic behind every font stack; its files cover Arabic only, so English pages don't download it |
| Sentence case | "Add to Cart", "Buy Now", "Proceed to Checkout", "View Full Cart", "Shopping Cart", "Customer Reviews" | "Add to cart", "Buy now", "Proceed to checkout", "View full cart", "Your cart", "Customer reviews" |
| "Free delivery", not "free shipping" | "Add $X more to unlock free shipping", "FREE standard shipping!", "Taxes and shipping calculated at checkout" | "Add $X more for free delivery", "You have free delivery", "Delivery calculated at checkout · Pay when your order arrives" (the second half only with cash on delivery on) |
| Solid colours only | Red-to-green gradient on the free-delivery bar | Solid brand red |
| No glows | Teal shadow under primary buttons; teal glow on focused checkout fields | None; checkout fields get an ink focus line |
| WhatsApp support near Add to cart | Delivery, cash on delivery, returns only | Fourth line "WhatsApp support · Questions? Message us", linking to the store's WhatsApp (Settings › Phone / WhatsApp) |
| Contact on every touchpoint | Footer WhatsApp button only | The number also shown as text beside it |
| Empty sections | A large "Sign in to review" box on every product with no reviews | One line: "No reviews yet. Bought it? Sign in to review" (the Q&A row was already one line) |

`app/storefront-brand.css` loads after every other storefront stylesheet and holds the badge and card-button rules,
so the older theme layers don't need editing one by one. Arabic translations were added for every new line.

## Checked

`npm test` (1556, including `tests/brand-phase1.test.ts`), typecheck, backend audit, Cloudflare build (Latin-1 check).
In a browser at 1440 px and iPhone 13 size: badge rgb(255,122,26) with rgb(18,18,18) text on cards and product page;
phone card buttons white with a red outline; product page buttons "Buy now" / "Add to cart" with no shadow; the
WhatsApp support line in the delivery box; the cart drawer's new wording; headings in DM Sans with IBM Plex Sans Arabic
behind it.

## Owner steps (settings and content, no code)

1. **Delivery times:** Online store › Theme editor › Delivery bar: set the areas to your promise, e.g.
   `Beirut | 2–3 days`, then each other area `| 3–5 days`. Existing stores keep their saved list; the new defaults only
   apply to a fresh store. Check that each area name matches a delivery zone name exactly.
2. **WhatsApp and socials:** Settings › General › Phone / WhatsApp: `+961 79 137 663`. Theme › Social links:
   Instagram `@yallahaul.lb`, TikTok `@yallahaul`, Facebook page. Both then show in the footer and on product pages.
3. **Accent colour:** Theme › Colours › Accent should stay `#ff7a1a` (the badges use it).
4. **Menu:** Online store › Navigation: point every item at a real category or page; remove "About us" until the page
   exists, or create it in Online store › Pages.
5. **Categories:** put every product in one (Persil and Arm & Hammer in Laundry, tissues in Toiletries).
6. **Products:** sentence-case names, square photos of at least 1200 px on white with no text, a short intro and bullets.
