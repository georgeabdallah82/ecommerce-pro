# Selling while the internet is down (till round 5, December 2026)

When the shop's internet drops, the POS keeps selling **for cash**. Each sale is kept on the till, the customer gets a
receipt marked pending, and the till sends the sale by itself when the connection is back. The server records it at
the time it was made, once, and lists anything that did not match for a manager.

## What the cashier sees

| Moment | On the till |
|---|---|
| Internet drops | A red line: "No internet. Cash sales are kept on this till and sent when the connection is back (n waiting)." |
| Scanning and searching | Work from the product list kept on the till (refreshed on opening and every 10 minutes while online). If that list is more than a day old, the line says to check prices. |
| Paying | Only Cash USD and Cash LBP are offered. A customer account, a discount code, a gift card, an exchange, a changed price or a discount above the cashier's limit need the server: the till says so and keeps the cart. |
| Sale done | "Sale kept on this till", the change to give, and **Print the receipt (marked pending)**: the shop's own receipt, numbered `PENDING-xxxxxx`, with "Made while the internet was down" under the header. |
| Internet back | The till sends what it kept, oldest first, and shows "n sales kept offline are now recorded (#6687 …)". |
| End shift | Refused while sales wait to be sent: the drawer holds their cash, so the count must include them. |
| Server refuses a kept sale | It moves to a list for a manager ("Show a manager"). It is never dropped. A manager records it by hand, then removes it from the list. |

A sale whose answer is lost (sent, then the connection drops before the reply) is kept the same way, under the
**same reference**. If it did reach the server, sending it again finds that sale and records nothing new.

## What the server does (lib/pos-offline.ts, `POST /api/pos/sale` with `offline`)

- **Refuses** anything a till never keeps offline: payments other than cash, a customer account, a code, a gift card, an
  exchange, a register that is not this cashier's on this POS, totals that do not add up, or too little cash.
- **Records** the sale with `createdAt` = when it was made (reports put it on the right day and shift), at the prices
  the till charged, with pounds at the rate the till showed. The order event and `tendersJson.offline` say it was made
  offline, when, and when it was sent.
- **Takes stock** from the shelf the POS sells from (the shop location when one is set, docs/pos-shop-stock-2026-12.md),
  never below zero.
- **Flags, never refuses,** what changed since: a price different from the product's price now, a discount above the
  cashier's limit, units the shelf no longer had, a rate different from the one now, a register closed before the sale
  arrived, a sale more than 7 days old, a till clock ahead of the server.
- Every offline sale is in the activity log (`pos.offline_sale`). A flagged one shows in **Admin › POS › Manager
  activity** as "Offline sale to check", and the owner is told by email and phone alert (Settings › Notifications ›
  "Tell me about order problems"; at most one alert every 10 minutes, as a till coming back can send many sales at once).

## Limits

- **Keep the till's page open.** The till works offline only if it was already open when the internet dropped: there is
  no offline copy of the page itself, so a reload during an outage shows the browser's "no internet" page.
- **Cash only, walk-in customers only**, as above.
- **Stock shown offline is the kept list's**: another till or the website may have sold the same units meanwhile. The
  server takes what the shelf has and flags the rest.

## Tests

- `tests/db/pos-offline.dbtest.ts` (real PostgreSQL): recorded at its time, on its register, with the drawer's cash and
  the stock; sent twice = once; another cashier learns nothing; a changed price, a discount over the limit and a short
  shelf are recorded and flagged (stock never below zero); pounds at the till's rate; a closed register flagged; card,
  customer, code, wrong register, wrong total and too little cash refused with nothing changed.
- `tests/pos-offline.test.ts`: the kept list's search and scan, the pending receipt, and the till's wiring.
- Checked in a browser on the local Cloudflare runtime (`ctx.setOffline`): register open, internet cut, a scan from
  the kept list, card not offered, cash sale kept, pending receipt printed, one sale waiting and nothing on the server;
  internet back, the till sent it and showed the number, the order recorded once with its time, one unit off the shelf,
  no page errors.
