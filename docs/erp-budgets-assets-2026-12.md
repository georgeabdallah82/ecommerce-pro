# Budgets and fixed assets (December 2026)

## Budgets (Admin › Finance › Budgets)

- **Planning.** For each income and expense account, plan what it should do in a year, month by month. The year is
  the calendar year. Amounts are in the account's natural direction (income as earned, expenses as spent), so they
  read straight against the books.
- **Comparing.** For each account the page shows:
  - the year's budget;
  - the budget so far (January to this month);
  - what the books show so far;
  - the difference and the percentage used.

  More income than planned, or less spending than planned, shows as good. The summary shows income, expenses and
  profit so far against budget, and the planned profit for the year.
- **Editing an account:** type the year's amount and spread it evenly. The leftover cents go to the first months, so
  the months add up exactly. Or set each month by hand.
- **"Start from last year"** sets every account that had activity last year to last year's month-by-month actuals,
  changed by a percentage (-90% to +500%) and rounded to whole dollars.
- **Who can use it:** viewing needs `accounting.view`, saving needs `accounting.manage`. Saving changes nothing in
  the books, and each save is logged.

## Fixed assets (Admin › Finance › Fixed assets)

Fixed assets are equipment the shop owns and uses for years: fridges, shelving, the till, a delivery bike. Stock for
sale is not an asset here.

**Adding an asset.** Each asset has a name, a kind, the purchase date, its cost, its useful life in years, and what
it will be worth at the end. It also records where the money came from:

| Option | What the books record |
|---|---|
| The bank | Equipment against Bank |
| Cash | Equipment against Cash |
| Owed to the supplier (no bill entered) | Equipment against Suppliers to pay |
| The owner's, or owned before the books | Equipment against Owner's equity |
| Already entered as a supplier bill | Moved from the supplier-costs expense to the asset, so it isn't counted twice |

**Depreciation** is straight line: (cost − value at the end) ÷ the life, a share each month, starting the month after
the purchase. The last month takes the rounding, so the total is exact. A month is posted to the books once it has
ended: Depreciation (6800) against Accumulated depreciation (1510).

**The register** shows, for each asset:
- cost and what it is worth now (book value);
- the monthly amount and the life left;
- its full schedule.

The totals show the cost of assets in use, depreciation so far, book value, and depreciation this year.

**Sold or scrapped.** Record the date it went and what it was sold for (0 if scrapped), and where the money went.
Depreciation stops the month it goes. The books then:
- take the asset and its accumulated depreciation off;
- record the money received;
- record the gain or loss in *Gain or loss on assets sold* (4900).

**Correcting an asset.** Edit the cost, life or dates; the books post the difference. Months that a shorter life or a
later purchase date no longer has are reversed.

**Voiding an asset.** Only for an asset entered by mistake. Everything it posted is reversed.

**Safety:**
- Adding, correcting, disposing of and voiding an asset all post to the books. Like a manual entry, each needs
  `accounting.manage` and the password (or a 2-step code) from the last few minutes.
- The database refuses:
  - deleting an asset;
  - changing a voided asset;
  - changing the money of one that was sold or scrapped;
  - a cost of 0 or below, an end value at or above the cost, or a life outside 1–600 months;
  - an unknown source of money.

**Postings:** the posting run (`lib/accounting-sync.ts`, `lib/fixed-assets.ts` `assetPostings`) runs daily, or from
Books › Update now. Documents:
- `asset:<id>:buy`
- `asset:<id>:dep:<YYYY-MM>`
- `asset:<id>:dispose`

A change in a closed month lands on the first open day, as with every other posting.

**New accounts:**
- 1500 Equipment and fixtures
- 1510 Accumulated depreciation
- 4900 Gain or loss on assets sold
- 6800 Depreciation

Migration `20261224220000_erp_budgets_assets` is additive.

## Also fixed

The total line in the finance dialogs ran its label and amount together ("Total$65.00"). This affected the supplier
bill, customer invoice, bank match, budget and asset dialogs. It now uses the shared summary-line style.

## Tests

- `tests/budgets-assets.test.ts` covers:
  - the depreciation schedule and rounding;
  - standing as of a day;
  - the postings (bought, monthly, sold at a gain, scrapped at a loss, voided);
  - budget spreading and copying;
  - variance;
  - the wiring and the migration.
- `tests/db/budgets-assets.dbtest.ts` runs against a real PostgreSQL and covers:
  - saving and reading a budget;
  - an asset's whole life in the books (purchase and every ended month);
  - a shorter life reversing the extra months;
  - selling at a gain;
  - voiding back to nothing;
  - the database's refusals.
