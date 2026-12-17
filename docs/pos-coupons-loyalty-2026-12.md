# Discount codes and loyalty coins at the POS (December 2026)

Step 3a of the ERP comparison (docs/pos-hub-2026-12.md). It adds two things: the shop's **discount codes** work at the
counter as they do online, and a **loyalty program**, where customers earn coins at the POS and spend them at the POS
or online. There is no database change: both use the existing tables (Coupon, CoinTransaction).

## Discount codes

- **At the POS:** a **Discount code** box sits under the cart, for every cashier. Type a code (any letter case), then
  **Apply**:
  - the server checks it and the cart shows "Code SHOP10: −$2.00";
  - a code that doesn't work says why: expired, not active yet, used up, the minimum spend, it doesn't apply to these
    products, already used by this customer, first order only, or the spelling.
- **The same codes and rules as online** (Admin › Discounts): percentage, fixed amount, and buy-X-get-Y; dates;
  maximum uses; minimum spend; which products or collections; once per customer; first order only.
- **Once per customer and first order only** need the customer on the sale: their account, phone or email.
- **Not at the POS:**
  - free-delivery codes, which give nothing in the shop;
  - a friend's invite code, which is for a first online order;
  - automatic discounts, which have no code.
- **A code or a discount you give, never both.** The hand discount box is hidden while a code is applied.
- **Counted with the sale:** in the same transaction, with a guard, so a code at its last use goes to one sale even from
  two tills at once. The order keeps the code (couponCode), so "once per customer" sees it next time, online too.
- **Returns** share the code's discount across the items, as with any discount.

## Loyalty coins

The store's existing coins: 1 coin = 0.01 of the currency, the same coins customers already see and spend online.

- **The rule is the owner's.** **POS setup › POS settings › Loyalty: coins a customer earns per $1 at the POS.** The
  default is 0: no coins are earned until the owner sets a rate. For example, 5 means 5% back.
- **Earning:**
  - the customer's account must be on the sale;
  - coins are earned on what they paid with money (cash in dollars or pounds, card, transfer, on account);
  - nothing is earned on what they paid with coins, store credit, a gift card or exchange credit;
  - the amount is rounded down. The done screen says "The customer earned 90 coins ($0.90 to spend)".
- **Spending:** **Coins** is a payment method when the customer on the sale has coins, 1 coin per cent, never more than
  they have. It can be split with other methods.
- **Returns:**
  - coins paid come back as coins, never more than were paid;
  - the coins earned on the share of the sale returned are taken off again, never more than were earned, and never
    below the customer's balance.
- **Coins never turn into cash.** If the cashier chooses cash on a sale paid partly with coins, only the part paid
  with money comes back as cash; the coins part goes back as coins, automatically, in the same return. The done
  screen lists both ("Give the customer $19.10", "90 coins given back").

The same applies to on-account sales, which makes returning them simpler. Choosing cash on a sale paid on account puts
that part back on the account, so the cashier never hits a refusal. The ways the value goes back are shown one line
each.

## Code

| File | What |
|---|---|
| `lib/pos-coupons.ts` | Price a code with the online rules; count it in the sale |
| `lib/pos-loyalty.ts` | The rate setting, balance, earn, spend, refund and claw back |
| `lib/pos.ts`, `app/api/pos/cart/route.ts` | Codes priced in the cart and the sale; coins spent and earned in the sale's transaction |
| `lib/pos-returns.ts` | Coins refunds; the automatic split (money back as money, coins as coins, on account to the account); claw back |
| `lib/pos-math.ts`, `lib/pos-returns-shared.ts` | `COINS` as a payment and refund method |
| `components/pos-till.tsx`, `components/pos-returns.tsx` | The code box, Coins, coins on the customer card and the done screens |
| `components/admin-till-settings.tsx` | The coins rate in POS settings |
| `app/admin/pos/page.tsx` | The POS menu: Loyalty program and Discount codes are now links |

## Tests

- `tests/db/pos-coupons-loyalty.dbtest.ts` (real PostgreSQL, 8 tests, run 3 times):
  - a code takes off, is counted and kept on the sale;
  - each rule (minimum, expiry, free delivery, products, a typo);
  - a code and a discount refused together;
  - once per customer;
  - a code at its last use from two tills at once;
  - coins are off by default, and the rate is clamped;
  - earned on money only, and only with the customer on the sale;
  - coins pay up to the balance and earn nothing themselves;
  - a cash return of a coins sale is split;
  - claw back is proportional and never below zero.
- `tests/db/pos-on-account.dbtest.ts` was updated for the automatic split: cash chosen on an on-account sale goes
  back on the account, with no cash from the drawer.
- `tests/pos-security.test.ts`: the code's rules on the server, counted in the sale, coins never paid out as cash.
- Browser walkthrough on the built Worker (15 checks), with axe on every new screen:
  1. the owner sets 5 coins per $1;
  2. an expired code is refused with the reason;
  3. SHOP10 takes 10% off;
  4. the sale earns 90 coins, and the code, the order and its count are saved;
  5. the customer card shows the coins;
  6. coins pay up to what the customer has, split with cash;
  7. a cash return gives $19.10 in cash and 90 coins back, and takes the earned coins off.
