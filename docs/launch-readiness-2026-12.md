# Launch readiness (R4, December 2026)

An end-to-end walkthrough of real order flows before the store leaves maintenance mode, the fixes it led to, and
what is left for the owner. The owner's checklist lives on **Admin › Launch** (`app/admin/launch`,
`lib/launch-checklist.ts`, facts from `lib/launch-facts.ts`), which reads the real store; this file records the
walkthrough.

## How it was run

A local copy on the Cloudflare runtime (the OpenNext build under `wrangler dev`), local Postgres with test data only, order
emails captured by a local stand-in for the Resend API. Browser steps used Playwright with a phone viewport. Test
orders were cancelled afterwards, their stock movements removed and settings put back.

## What was tested

| Area | What was checked | Result |
| --- | --- | --- |
| Bank transfer order | Checkout, thank-you page with bank details, guest order page (`?email=`), admin "Mark as paid" | Works |
| Bank transfer email | Confirmation shows bank, account name, account number, reference, instructions (HTML and text) | Fixed, re-checked |
| Cash on delivery order | Checkout, confirmation email, Confirm → Start preparing → Send out for delivery, "Your order has shipped" email | Works |
| Driver | Create and assign a driver, `/driver/<token>` on a phone (amount, address, Call/WhatsApp/Map), "Delivered" | Works: DELIVERED, PAID, cash collected = order total |
| WhatsApp | Order page "Open the confirm message" wa.me link: international number, complete message | Works |
| Order lookup | Menu "Track an order" and the old `/track` address | Fixed |
| SEO | Titles, descriptions, Open Graph, Product/BreadcrumbList/Organization/WebSite data, robots.txt, sitemap | Works |
| Canonical tags | Policies, blog, custom pages | Fixed, re-checked in the runtime |
| Admin › Launch | Ways to pay; card item stages | Works |

## Fixes

1. **Bank details in the order confirmation email** (`lib/email.ts`). For an unpaid bank transfer order with a
   total, the email now carries Bank / Pay to, Account name, Account number and Reference (the order number), plus
   the instructions, from the same public payment settings the thank-you page uses. With no bank details set it
   says "We'll contact you with the bank details."
2. **`/track` was a 404.** The menu editor's "Track an order" link now points to `/orders/lookup`, and
   `app/track/page.tsx` permanently redirects (308) there for menus already saved with the old link.
3. **Canonical and language tags** on the refund, privacy, terms, blog and custom (`app/[handle]`) pages, through
   `storeAlternates()` as product pages already did.
4. **Admin › Launch knows every way to pay.** The payments item lists cash on delivery, card, bank transfer and
   wallet. A new "Card payments work" item, only when card is on: TO DO without Areeba merchant details, TO DO until
   one card payment has gone through, a warning until `AREEBA_WEBHOOK_SECRET` is set, then OK.

Tests: `tests/launch-checklist.test.ts` (ways to pay, card stages, facts, redirect, bank email, canonical tags),
`tests/page-titles.test.ts` (accepts `generateMetadata`).

## Left for the owner

Everything on Admin › Launch under "Before you open", plus:

- Settings › Notifications: summary email address set and "Tell me about order problems" on, so the R3 store
  health alerts reach someone.
- Online Store › Policies: read and adjust the refund, privacy and terms text.
- Card, if used: Areeba merchant details, one real small card payment refunded afterwards, and the notification
  secret from Areeba Merchant Administration handed to the developer for `AREEBA_WEBHOOK_SECRET` (Cloudflare
  secret; never through chat or email).
- Bank transfer, if used: bank details in Settings › Payments.
- Last: "ready to launch" to the developer (backup, then test orders cleared), then maintenance mode off.

After opening: Google Search Console with the sitemap, Arabic, social links, footer line, Instagram Shop, ad
tracking, WhatsApp Cloud (optional), an uptime monitor, and raising DMARC after a few weeks of clean sending.

## Noted, not changed

- Marking a bank transfer as paid sent the customer nothing. Added afterwards: a "Payment received" email
  (`sendPaymentReceivedEmail`, Settings › Email & messaging › "Bank transfer payment received", on by default),
  checked on the local runtime with a real order, on and off.
- WhatsApp Cloud messages and real card payments were not exercised: they need production keys and a real card.
