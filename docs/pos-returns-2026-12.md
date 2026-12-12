# Returns, exchanges and refunds at the till (December 2026, Phase 4)

A customer brings items back to the shop. The cashier finds the sale, chooses what comes back and whether each item
can be sold again, and either gives the money back or uses it as credit for new items (an exchange). It is built on
the store's existing returns (`lib/returns.ts`, the `ReturnRequest` table), so a till return shows wherever returns
already show, and the over-return rules are the same ones the admin uses. Online orders are still returned from
Admin › Returns; the till only takes back till sales.

## At the till

1. **Returns** (top bar) → type the **receipt number**, or the customer's **whole phone number** (sales from the last
   6 months; when several match, a list to choose from). Phones are only ever shown masked.
2. The sale shows each line: how many were bought, how many already came back, and what each unit was really paid
   (its price less its share of the sale's discount). Earlier returns on the sale are listed.
3. Choose how many of each come back, and for each line **Back on the shelf** or **Damaged (not restocked)**, and the
   reason (a list, or "Other" with your own words).
4. The **refund value** is shown, worked out the same way the server records it. Then either:
   - **Refund**: Cash USD, Cash LBP (at today's rate, rounded down to the note step, as change is), Card (on the bank's
     machine) or Bank transfer. The till then says exactly what to hand over, or
   - **Exchange for new items**: the value goes into the cart as an **exchange credit**. Scan the new items and charge:
     the customer pays the difference (any way a sale is paid, pounds included), or, when the credit is worth more,
     the till asks how the rest goes back and says how much to give.

## The rules

| Rule | How |
|---|---|
| Never more back than was bought | `normalizeReturnItems` (lib/returns.ts) against everything already returned on the sale, checked again inside the transaction |
| Never more money than was paid | Each unit is worth its share of what the line was paid after the sale's discount (`lineNetValues`, `unitsRefund`): returning a line one unit at a time gives back exactly what it cost. Also capped at what is left to refund on the order |
| The server decides the amount | The till sends the value it showed (`expectedValue`); a different value (another return just made, a changed sale) is refused with `RETURN_CHANGED` and the till reloads the sale |
| One transaction | The return, its restock, its refund record and the order's status are written in one all-or-nothing transaction on the cashier's locked open register (`requireTransaction`). An exchange's return and its new sale are the **same** transaction: if the new items cannot be sold (another sale took the last one), the return is undone too |
| Two returns at once | The order row is guarded (`updatedAt`), and the register row is locked: the second waits, sees the first, and is refused if nothing is left |
| Sent twice | Each return has its own reference (`ReturnRequest.clientRef`, unique), bound to its cashier: a retry after a lost answer gives back the same return, never a second refund |
| Sellable vs damaged | Sellable items go back on the shelf with a `RETURN` stock movement on the sale's number (reason `Till return <id> (<item>): <reason>`). Damaged items are recorded on the return (`ReturnItem.condition = DAMAGED`) and never added to stock |
| Card and transfer | Only up to what the sale took that way, less what already went back that way. Cash may be given for any sale |
| Cash out of the drawer | Never more than the drawer should hold in that currency |
| Manager approval | A return or exchange worth **$25 or more** (Admin › Till › "Returns from this amount need a manager"; 0 = every return) needs a manager's PIN. Staff who may approve (owner, admins, managers) approve their own. The approver is recorded |
| Who did it | The cashier, the register shift, the approving manager, the method, the pounds and the rate are kept on the return, on the order's history and in the staff activity log (`pos.returned`) |

## Money and the drawer

- The original sale gets a `refunded` payment record for the value; it becomes **Partly refunded**, or **Refunded**
  when everything has come back.
- An exchange sale records its credit as a payment **Exchange credit** (`EXCHANGE`), plus whatever the customer paid.
- The **shift report** shows refunds (count and total), refunds by method (Cash USD, Cash LBP, Card, Bank transfer,
  Exchange credit), **net sales**, and a **Cash refunds** row in the drawer table. What the drawer should hold, in
  each currency, takes cash refunds out, so the close counts them.
- Receipts show the returns made on a sale ("Returned …", "Refunded · Cash USD −$20.00") and "PARTLY REFUNDED" or
  "REFUNDED"; an exchange sale's receipt says which receipt it exchanged.

## Database

`prisma/migrations/20261212150000_pos_returns`: optional columns on `ReturnRequest` only: `posShiftId`, `cashierId`,
`approvedById`, `refundJson` (how the money went back, what left the drawer, the rate), `exchangeOrderId`, and
`clientRef` (unique; empty for every existing return). An index on `posShiftId`. Nothing removed or rewritten;
existing returns are untouched.

## API

| Route | What |
|---|---|
| `GET /api/pos/returns?number=` | A till sale with what can still come back. `pos.sell`. |
| `GET /api/pos/returns?phone=` | The customer's till sales from the last 6 months, without phones. `pos.sell`. |
| `POST /api/pos/returns` | Records a return and its refund on this cashier's open register. `{ check: true }` only checks it (and a manager's approval) before an exchange goes into the cart. `pos.sell`. |
| `POST /api/pos/sale` | Takes an optional `exchange` (the items coming back, their value, how any rest goes back, the approval). |
| `GET /api/pos/session` | Also gives `returnApprovalCents`. |

## Tests

- `tests/pos-returns.test.ts`: the arithmetic (discount shares, unit-by-unit refunds, pounds), the setting, and how
  returns are recorded.
- `tests/db/pos-returns.dbtest.ts` (real PostgreSQL): refund after discount and restock; damaged not restocked;
  over-return refused; wrong value refused; full refund; the same return sent twice; two returns of the last unit at
  once; manager approval (wrong and right PIN); card refund only for card sales; exchange both ways; an exchange whose
  new item is taken at the same moment keeps nothing; the drawer's expected cash with refunds; lookup by number and
  phone.
- Browser walkthrough on the built Worker: refund in dollars, damaged item in pounds (refused until the drawer had
  pounds), receipt with returns, card off for a cash sale, approval with a wrong then right PIN, exchange paying the
  difference, exchange giving the rest back in pounds, lookup by phone, and a shift report whose counted drawer
  matches with the cash refunds taken out.

## Known limits

- A return needs the sale (receipt number or phone). Returns without a receipt are not taken at the till.
- One way of giving money back per return (no split refund); a split can be done as two returns.
- Card refunds are recorded; the money itself goes back on the bank's card machine.
- Found by reading the code (not tested, not changed): in `lib/returns.ts`, `alreadyReturnedQuantities` counts both an admin return's items **and**
  its restock movements, so after an admin return with restock, a second admin return of the rest of that line can be
  refused as "exceeds the quantity purchased". Till returns do not hit this (their stock movements are named
  differently). To fix with its own tests in the admin returns.
