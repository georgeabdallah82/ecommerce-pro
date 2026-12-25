# Held sales, customers, gift cards and store credit at the till (December 2026, Phase 8)

Built on what the store already has: customer accounts, the customer wallet (shown to customers as their wallet; at
the till it is called **store credit**), and gift cards (Admin › Gift cards, and gift card products). Nothing new is
stored in the database: every payment and refund is written to the same records online checkout and the admin use.

## At the till

| What | How |
|---|---|
| **Hold a sale** | **Hold** (top of the cart), with an optional name ("lady in the blue coat"). The cart clears for the next customer. **Held (n)** lists held sales; choosing one brings it back, and the sale on the counter (if any) is held in its place. At most 10, kept on this till for a working day, per cashier: items and discount only, never customer details. Prices and stock are checked again when a sale comes back |
| **Find a customer account** | In "Add customer", type the customer's **whole** phone number or email and **Find**. The till shows a short name ("Layla H."), a masked phone or email, and their store credit; never a list to browse. The sale then goes into the customer's order history |
| **Pay with store credit** | Once the account is found, **Store credit** pays up to the customer's balance (and up to what is owed). Can be split with any other payment |
| **Pay with a gift card** | **Gift card**, type or scan the code (dashes and spaces do not matter), **Check**: the till shows its balance and pays what it can. Receipts show the card by its last four characters only |
| **Sell a gift card** | Gift card products are sold like any item (set the product's stock tracking off). When the sale is recorded, the card is created with the item's price: the **code is shown** on the "sale complete" panel and **printed on the receipt** for the customer. A gift card cannot pay for another gift card |
| **Refund to store credit** | In Returns, for a sale made to a customer account. Not offered for walk-in sales |
| **Refund to the gift card** | In Returns, for a sale paid by gift card: the money goes back onto that same card, never more than it paid |

## The rules

- **Never spent twice.** A gift card is spent with one guarded update (`balance >= amount`, still active, in the same
  currency); store credit is spent after locking the customer's row and reading their balance. Both happen inside
  the sale's one transaction: if anything else fails, the balance is untouched. Two sales spending the same card or
  credit at the same moment: one wins, the other is told the balance changed.
- **Only customers.** Store credit and the sale's account are only ever a customer account that is active; a staff
  account is refused.
- **Lookups are limited.** Customer and gift card lookups need the till permission, are limited per cashier (120 and
  60 an hour), are refused when the limit cannot be checked, and never return a full email, phone or gift card code.
- **A sold gift card is not returned at the till** (its balance may already be spent). The owner can stop a card in
  Admin › Gift cards.
- On the order, a gift card or store credit payment is recorded as **WALLET** (a balance the store holds); the
  sale's own record keeps the exact method, and reports, receipts and shift reports show "Gift card" and "Store credit".
- Gift card and store credit are not cash: they never change what the drawer should hold.

## API

| Route | What |
|---|---|
| `GET /api/pos/customers?q=` | A customer account by whole phone or email. `?id=` reads the one on the sale again. `pos.sell` |
| `GET /api/pos/gift-cards?code=` | A gift card's balance and whether it can pay, by its last 4. `pos.sell` |
| `POST /api/pos/sale` | Takes `customer.accountId` and `giftCard.code`; tenders `GIFT_CARD` and `STORE_CREDIT`; returns `giftCards` sold |
| `POST /api/pos/returns` | Refund methods `STORE_CREDIT` and `GIFT_CARD` |

## Not done here

- **Loyalty coins** at the till: the store has coins customers can spend online, but no rule that earns them (they
  are given by hand in the admin). Earning rules are a separate decision for the owner.

## Tests

- `tests/pos-retail.test.ts`: the payment arithmetic, what a cashier sees of a customer, gift card codes, and where
  the checks are made.
- `tests/db/pos-retail.dbtest.ts` (real PostgreSQL): lookup by phone (never a staff account); store credit pays, is
  never overspent, and two spends at once give one; refund to store credit for a customer's sale, refused for a
  walk-in; gift card pays once and a refund goes back onto it; two spends of one card at once give one; a gift card
  sold at the till is a real card on the receipt, cannot pay for itself and is not returned; a refused gift card
  keeps nothing.
- Browser walkthrough on the built Worker (18 checks): hold and recall with swap, account found and masked, store
  credit payment, gift card check and payment, gift card sold with its code on the panel and receipt, refund to store
  credit, the right refund choices for a walk-in gift card sale.

# Phase 9: price changes approved by a manager, dark mode, and the POS name

## Changing a price at the POS (manager override)

- Staff who may give discounts see **Change price** under each line. The new price must be **lower** than the
  product's own, with a reason (Damaged box, Price match, Last one / display item, Manager decision, or their own
  words). The line shows the old price struck through, the new one, and why.
- When charging, a **manager approves with their PIN** (one approval covers changed prices and a discount above the
  limit on the same sale). Staff who may approve (owner, admins, managers) approve their own. A wrong PIN is refused
  before payment, and the PIN lock (5 tries, 15 minutes) applies.
- The server decides: a higher price, no reason, or a cashier without the discount permission is refused
  (`OVERRIDE_NOT_ALLOWED`); the price recorded is checked again when the sale is saved.
- Recorded on the sale: each item's new price (the order line), and in the sale's record `overrides` (product, old
  price, new price, quantity, reason) and `overrideApprovedById`; the order history says "Price changed: … approved
  by …". Reports count the price actually charged.

## The POS wears the admin's look

The POS used to have its own palette and a black bar. It now uses the admin's design system, the same as every
admin page (docs/admin-liquid-glass-2026-12.md):

- **Tokens.** Every POS colour, radius, shadow and the font (Inter) come from the admin's tokens
  (`app/admin/admin-overhaul.css`), which `app/pos/page.tsx` now loads with `admin-glass.css`. The POS root carries
  the admin marker (`adminShell posShell`), so the admin's scoped rules apply there too: the page colour and soft
  brand glow, inputs, dropdowns and focus rings.
- **Brand colour.** The accent follows the store's published Primary colour (`lib/admin-accent.ts`), as in the
  admin: buttons, the selected payment method, links and highlights are the brand red. Text on light accent
  backgrounds uses the stronger accent shade, so it stays readable (WCAG AA). Only errors are red: information
  ("Sending 2 kept sales…", "shift ended by…", the customer account and exchange credit boxes) is neutral grey,
  and good news (a coupon applied, the sale done tick) is green, so none of it reads as an error when the brand is red.
- **Liquid Glass.** The bar is the admin's glass top bar; the cart, product tiles, search, gate cards and dialogs use
  the admin's glass surfaces, hairlines and depth; buttons are the admin's buttons. The store's logo shows in the bar
  (its dark version in dark mode) when one is set.
- **Light or dark** is each staff member's own **Appearance**, the one the admin uses (`AdminAppearanceProvider`):
  the sun / moon button in the POS bar changes it and saves it to the person's account, so the POS and the admin
  stay the same. It is applied before the first paint on the POS address too (`app/layout.tsx`), like the admin.
  The glass level and effects from Admin › Appearance apply on the POS as well.
- The receipt keeps its white paper in both modes.

## Named POS

"Till" is now **POS** everywhere staff read it: the admin menu and page (Admin › POS), the POS bar and tab title,
Reports › POS, the role permission ("POS (point of sale)"), messages and help. Addresses and code names are unchanged
(`/admin/pos`, `pos.yallahaul.com`).

## Admin › POS page

The page now uses the admin's own spacing: padded cards, normal-size headings, a centred column (980 px at most),
short boxes for numbers, and the same buttons as the rest of the admin. It works the same at phone width.

## Tests (Phase 9)

- `tests/db/pos-overrides.dbtest.ts` (real PostgreSQL): approval required, wrong PIN refused, recorded with reason
  and manager; self-approval for managers; higher price, no reason, no permission refused; same price is no change.
- Browser walkthrough (17 checks): named POS, follows the device's dark mode, change price with a wrong then right
  PIN, sale records it, switch to light kept after reload, axe in dark and light.
