# Google Ads: Consent Mode, enhanced conversions, feed delivery (December 2026)

Part 2 of the Google Ads / SEO review. Part 3 (Arabic addresses under `/ar/`) is separate.

## Google Consent Mode v2

Settings › Tracking › "Google Consent Mode" (on by default; the `tracking.googleConsentMode` setting, off only when `'false'`).

- **On:** Google's tag (GA4 and Google Ads) loads on every store page at once, with every consent set to
  `denied` (`ad_storage`, `analytics_storage`, `ad_user_data`, `ad_personalization`). It also sets
  `ads_data_redaction` and `url_passthrough`. Google sets no cookies and receives only anonymous pings,
  which it uses to estimate visits and sales from shoppers who don't accept. When the shopper accepts,
  the tag is told `granted`. A returning shopper who already accepted starts with `granted`.
- **Off:** as before: nothing from Google loads until the shopper accepts.
- Meta and TikTok always wait for Accept.
- The cookie banner adds one sentence while Google's tag runs before a choice:
  "Until you choose, Google only receives anonymous visit signals, without cookies."

Code: `components/tracking-scripts.tsx` (`GoogleTag`), `components/cookie-consent.tsx` (`ConsentTracking`, `CookieBanner`).

Checked in a browser against local next dev:

| Visitor | Consent | Cookies | Requests |
|---|---|---|---|
| New, before choosing | default denied | none | gtag.js, cookieless GA/Ads pings; no Meta |
| Accept | update granted | `_ga`, `_gcl_au` | Ads, Meta pixel; gtag.js not loaded twice |
| Decline | default denied | none | cookieless GA ping only |
| Returning, accepted | default granted | `_ga`, `_gcl_au` | as Accept |

## Enhanced conversions

On the order confirmation page, the Purchase conversion is preceded by
`gtag('set', 'user_data', { sha256_email_address, sha256_phone_number })`. The values are hashed on the
server (`app/order/success/page.tsx`); the phone is hashed in E.164 form with the `+`, as Google expects.
The Ads tag is configured with `allow_enhanced_conversions: true`.

**Owner step:** Google Ads › Goals › Settings › Enhanced conversions: turn on, method "Google tag".

## Merchant feed: delivery

`/feeds/products.xml` now gives every item a `<g:shipping>` per country the shipping zones cover: the
cheapest active rate for that country, or 0 when the item's price reaches the free-delivery threshold
(Settings › Checkout, or a zone's own free-above amount, whichever is lower). Countries that aren't
2-letter codes after normalising are skipped. `g:product_type` was already filled from collections.

Code: `lib/product-feed.ts` (`cheapestShippingByCountry`), `app/feeds/products.xml/route.ts`.

## Still open

- The pre-order item has no `availability_date`; Google may reject it. The product has no date field yet.
- Owner: check the IDs under Settings › Tracking, verify the site in Search Console (DNS record in Cloudflare),
  and after launch submit `/sitemap.xml` and run PageSpeed Insights.
