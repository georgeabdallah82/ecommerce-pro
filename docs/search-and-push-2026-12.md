# Search bar and push prompt (December 2026)

Checked on a local copy of the live store (real theme and products) on a computer (1280) and a phone (390).

## Search bar (`components/store-nav-fixed.tsx`, `components/search-suggestions.tsx`)

- **One clean focus ring around the whole bar:** red, with a soft glow.
  - Before, the text box's own focus outline was clipped by the bar's rounded edges, leaving broken red corner marks beside a separate ring around the Search button.
  - The Search button keeps a visible keyboard focus (a white ring inside it).
- **Something useful before typing.** The box used to say only "Type a product name or keyword above…". It now shows:
  - **Recent searches:** the last 6 searches in this browser, with Clear. They're kept on the device only (`lib/recent-searches.ts`) and saved when the shop shows results for a search.
  - **Shop by category:** the store's categories that have products, as chips.
  - With neither to show, the box stays closed.
- **Phones:**
  - The search sheet's made-up "POPULAR: Essentials, Starter Kit…" chips are replaced by the same suggestions.
  - The keyboard's Search / Enter key now opens the results. The text box wasn't in a form, so Enter did nothing.
  - The search row is one bar like the header's, with 16 px text so iPhones don't zoom in.

## Push notification prompt (`lib/push-opt-in.ts`, `components/push-opt-in.tsx`)

The "Get deals before anyone else" box used to open 6 seconds after any visitor arrived, in the same corner as the cookie banner. It now waits until:

- **the cookie banner has been answered;** it never opens on top of it;
- **the visitor shows interest:** a second page viewed in this browser, or something in the cart.

After that it opens a few seconds later, as before. Every other rule stays:

- "Not now" hides it for 30 days.
- It never shows on checkout, in the admin, after a yes, or where the browser blocks notifications.

Checked in a browser: on a first visit it stayed hidden with the cookie banner up, and still after the cookie choice on the same page. It appeared on the second page, alone.
