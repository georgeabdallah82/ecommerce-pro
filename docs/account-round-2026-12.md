# Account round (2026-12)

## Account hub (`app/account/page.tsx`)

On a phone the account page was one column of about 6,000 px. Five stat cards were followed by a "Rewards"
card that showed the wallet and coins a second time. Below that came 20 orders, then the password, data and
delete-account forms, all open. Sign out sat at the top.

It is now a hub of about 1,300 px:

- a greeting by first name, with the email, beside a red initial;
- three quick tiles: Orders, Wallet, Coins;
- Buy again (unchanged);
- the three latest orders, with readable dates ("Nov 12, 2026"), and **View all** when there are more;
- the account's pages as a list: Your orders (count), Wallet & coins, Notifications (unread count), Wishlist,
  Addresses. On computers it sits beside the orders;
- the address book;
- **Account settings**: Change password, Your data and Delete my account fold away (`<details>`), and
  Sign out comes last.

Inside a fold, the password and delete forms lose their own card and heading; the fold's title is the heading.

## Empty states and dates

- **Orders list** (`/account/orders`): readable dates.
- **No search results**: the store's categories that have products are chips under "See all products". The
  "0 products" line above the empty state is gone. The shop's collections now carry their count of active
  products (`app/shop/page.tsx`).
- **Empty cart**: the icon is a red bag on cream (it was ink on the theme's dark red).

## Tests

`tests/account-round.test.ts`. `tests/account-polish.test.ts` and `tests/cancel-delete-breadcrumbs.test.ts`
were updated for the hub.
