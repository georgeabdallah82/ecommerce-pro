# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Households in Lebanon (primary; their needs win when choices conflict).** People buying home, kitchen, cleaning,
  laundry and personal-care items for their own home, mostly on a phone, often paying cash on delivery. They want to
  find the item, trust the price and the delivery, and order without creating friction.
- **Bulk and small-business buyers (important second audience).** Shops, offices, restaurants and resellers buying in
  quantity through the Wholesale page and quantity deals. Price per unit, big packs and fast reordering matter most.
- **Store staff (the admin at admin.yallahaul.com).** The owner and staff with roles (Owner, Admin, Manager,
  Support, Editor and custom roles) running orders, products, stock, customers, marketing, the online store, and the
  books (accounting, VAT, payables, receivables, payroll, bank reconciliation, budgets, fixed assets).
- **Cashiers at the shop counter (the till at pos.yallahaul.com).** Fast sales by scan or search, cash/card/transfer,
  USD and LBP with a locked exchange rate, receipts, shifts and cash drawer, returns with manager approval, offline
  cash sales.
- **Delivery drivers (/driver).** Their delivery list and status updates on a phone.
- **Business customers paying invoices** through a private invoice link (/bill), by card, transfer, Whish or OMT.

## Product Purpose

Yalla Haul is the owner's own store, not a product sold to others. It sells everyday home goods online across Lebanon
and runs the whole business behind it in one system: the online store, the shop till, deliveries and the books.
Success means households order again because paying and delivery felt safe and easy, wholesale buyers reorder in
bulk, and staff run sales, stock and accounts from one place without spreadsheets.

## Positioning

All four, confirmed by the owner as the reasons to choose Yalla Haul over other Lebanese stores and Instagram sellers:

1. **Cash on delivery, no risk:** pay when it arrives; trust is the main selling point.
2. **Fast delivery everywhere:** Beirut in 2–3 days, other regions 3–5 days, all of Lebanon; free delivery over a
   threshold the owner sets (currently $100).
3. **Lower prices and bulk deals:** quantity discounts ("Buy 2, save 10%"), big packs, a Wholesale page.
4. **Everything for the home in one place:** a wide range of trusted brands in one order and one delivery.

## Operating Context

- Shoppers browse on phones first, in English today; Arabic (right to left, at /ar/...) is built and switched on by
  the owner in the theme editor when ready.
- Orders are confirmed over WhatsApp and by phone; the courier calls on arrival. WhatsApp is also the support channel.
- Prices are in USD; LBP is shown and accepted at the till and on invoices at a rate the owner sets.
- The homepage and its sections are arranged by the owner in the theme editor (hero slider, offer banners, categories,
  product rows, spotlight, store promises); design work styles these sections and must not hard-code their order or
  content.
- Staff use the admin on a computer and a phone, in light or dark ("Midnight Pro") appearance per person.
- The store stays in maintenance mode until the owner opens it; staff who are signed in see the live store.

## Capabilities and Constraints

- Stack: Next.js 16 on Cloudflare Workers (OpenNext), Neon Postgres through Prisma, R2 for media, Areeba for card
  payments. Storefront styles are global CSS files in `app/` (the current look is in `app/storefront-refresh.css`);
  the admin uses CSS modules with light and dark themes.
- Payments: cash on delivery, card (Areeba), bank transfer, Whish and OMT (invoices), store wallet; pre-orders.
- Selling tools: flash sales, quantity deals, occasions, bundles, back-in-stock alerts, wishlists, reviews and
  questions, reorder ("Order again"), customer price lists.
- The Android staff app (`android-admin/`) exists but is on hold; do not change it unless the owner asks.
- Terminology: "cash on delivery", "delivery" (not "shipping") for customers; "the till" for the POS; "the books" for
  accounting.
- Undecided: when Arabic is switched on for customers; the launch date (the store is in maintenance mode).

## Brand Commitments

- Name: **Yalla Haul** (domain yallahaul.com). The logo, brand colours and fonts are managed by the owner in the theme
  editor; there is no DESIGN.md yet, so the current storefront is the incumbent look.
- Voice: plain, short, friendly words; no jargon for shoppers or staff. Every customer-facing text has an Arabic
  version in `lib/i18n-ar.ts`.

## Evidence on Hand

- Real product catalogue with photos (mostly white-background product shots), prices and sale prices; public feed at
  `/feeds/products.xml`.
- Real store promises: cash on delivery, delivery times and free-delivery threshold, returns policy, WhatsApp support.
- Very few customer reviews so far; no testimonials, press, case studies or sales figures. Do not invent any.

## Product Principles

1. **Trust before everything:** price, delivery time and "pay when it arrives" are visible wherever a decision is made.
2. **Phone first, households first:** the common path (find, add, order) is fastest on a phone; bulk and wholesale
   needs are served without slowing it down.
3. **The owner stays in control:** layout, sections, offers and texts come from the owner's settings, not hard-coded
   design.
4. **One system, one language of work:** store, till, deliveries and books share the same words, data and rules.
5. **Two languages, equal care:** everything works in English and in Arabic (right to left).

## Accessibility & Inclusion

- WCAG 2.1 A/AA: axe checks run in CI on the store pages (computer and phone sizes, English and Arabic) and on the
  admin in light and dark; keyboard paths for the phone menu, filter sheet, photo zoom and cart drawer are tested.
- Right-to-left Arabic layouts; reduced-motion preferences honoured; tap targets sized for phones.
