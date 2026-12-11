# Speed and images (December 2026)

How fast the storefront loads on a phone, what changed, and the one switch the owner still has to turn on.

## How it was measured

A copy of the live storefront (the published theme, products and their photos from R2) ran on the built Worker
under `wrangler dev`. Each page was loaded three times in Chromium with a phone profile close to Lighthouse's,
and the middle result kept:

- 412 × 823 screen at 1.75× density, CPU slowed 4×
- slow 4G: 150 ms latency, 1.6 Mbit/s down, 750 Kbit/s up
- empty cache, cookie banner already answered ("denied", so no tracking pixels)

LCP is "largest contentful paint": when the biggest thing on screen (usually the main photo) has appeared.
Google counts under 2.5 s as good. Layout shift stayed at 0 on every page before and after.

## Results

| Page | Before: LCP | Part A: LCP | Parts A + B: LCP | Before: download (photos) | A + B: download (photos) |
|---|---|---|---|---|---|
| Home | 3.1 s | 3.0 s | **1.4 s** | 1345 KB (883) | **553 KB (87)** |
| Shop | 2.9 s | **1.6 s** | 1.6 s | 875 KB (406) | 579 KB (105) |
| Collection | 3.3 s | 2.6 s | **1.3 s** | 1135 KB (699) | **467 KB (27)** |
| Product | 5.9 s | 5.9 s | **1.4 s** | 1128 KB (699) | **485 KB (53)** |
| Cart | 2.8 s | 2.7 s | 2.5 s | 1260 KB (834) | 510 KB (80) |

The product page was slowest because its main photo is a 599 KB, 1080 px PNG shown about 340 px wide.

## Part A: load the right photos first (live with this change)

- The first product photo on the shop and collection grids, and the main photo on a product page, are fetched
  first (`fetchpriority="high"`). The first four cards load straight away; the rest wait until they scroll near
  the screen (`loading="lazy"`).
- Hero banners keep loading straight away at high priority, as before.
- Footer logos wait until they are near the screen.

## Part B: right-sized photos (on since Image Transformations was enabled)

Photos are stored once, up to 1600 px wide. With Part B each photo also lists smaller copies made by Cloudflare
Image Transformations (`/cdn-cgi/image/width=…,quality=80,format=auto,fit=scale-down/<photo>`), and the phone
picks the smallest one that is still sharp for how wide the photo is shown (`lib/image-url.ts`: cards, product
gallery, thumbnails, heroes, category icons). `format=auto` sends AVIF or WebP where the browser takes it.

Only the store's own photos are resized (`/api/media/…` and `/stock/…`, PNG/JPEG/WebP/AVIF). SVG logos, photos on
other sites and the image proxy are left alone.

Sharpness: at a 3× phone screen the resized copies differ from the originals by about 1 in 255 per pixel on
average (product photo 1.2, card 0.4). They look the same side by side.

**Safety net.** If a resized copy fails (for example the Cloudflare switch is turned off again), a small script in
the page head (`RESIZE_FALLBACK_SCRIPT`) removes the resized list from that photo and loads the original. It runs
before the page becomes interactive, so it also covers photos drawn by the server. Tested with Part B on and no
resizer at all: every photo on the home, shop, collection and product pages still loaded (photos in the
side-scrolling rails load when scrolled to, as they should).

### Turning Part B on

1. Cloudflare dashboard → the yallahaul.com zone → **Images → Transformations** → enable for yallahaul.com.
   The free allowance is 5,000 different resized copies a month; each photo makes at most four or five.
2. Check that it works — this should answer 200 with an image:
   `https://yallahaul.com/cdn-cgi/image/width=200,format=auto/api/media/1788990274617-r2eksv.png`
   (done: it answers 200 with a 7 KB AVIF; the 480px copy of the 599 KB product photo is 16.5 KB).
3. Set `IMAGE_RESIZING_ENABLED = true` in `lib/image-url.ts` (one-line PR; the test in
   `tests/image-url.test.ts` that expects it off changes with it).

## What was not changed

- Upload shrinking (`lib/optimize-image.ts`) is unchanged. Photos added by import or "save from URL" still keep
  their original size; Part B covers those once it is on.
- No new dependencies. No change to how photos are stored or served (`/api/media/[key]`, cached for a year).

## Checks

- `tests/image-url.test.ts`: the switch is off; which addresses are resized; the widths offered; the wiring in the
  storefront components and layout; and the fallback script (resized list dropped, original reloaded, `<picture>`
  sources removed, a truly missing photo left to the placeholder).
- Browser end-to-end and accessibility runs (`scripts/e2e/write-path.mjs`, `scripts/e2e/accessibility.mjs`) pass on
  the built Worker.
