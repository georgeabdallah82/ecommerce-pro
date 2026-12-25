# Payroll from staff time (December 2026)

Monthly pay for staff, built from the hours they already clock (Staff time) and their till commission. Advances
are taken back automatically, and each paid payroll goes into the books and the cash forecast.

Admin > Finance > **Payroll**. Only the owner and admins see it (`payroll.view` / `payroll.manage`). Managers don't
see what people are paid. A custom role can be given it.

## Pay

For each staff member, **Set pay**:
- **A monthly salary**, or **an hourly rate** applied to the hours they clock in Staff time. Only the part of a shift
  inside the month counts, so a shift running past midnight on the last day is split correctly.
- **Add their till commission**: their commission for the month from Staff time (the rate there, on what they rang
  up at the POS, less refunds). On by default.

"Take off the payroll" removes their pay. Payrolls already prepared keep their lines until prepared again.

## Advances

**Record an advance**: who, how much, cash or bank transfer, date, note. The next payroll takes it back from their
pay. If it's bigger than one month's pay, the rest waits for the following month. An advance can be voided (with
a reason) until a payroll has taken it back. Advances are never edited or deleted.

## A month's payroll

1. Choose the month (this one or up to five before) and **Prepare payroll**. Everyone with pay set gets a line:
   pay (salary, or hours x rate), commission, minus any advances they still owe.
2. On the draft, add a **bonus**, **deductions** (taken off this month's pay, for example unpaid leave or a fine) or
   a **note** per person, and save the line. Deductions can't be more than the pay.
3. **Prepare again** any time before paying: it picks up the latest hours, commission and advances, and keeps the
   bonuses, deductions and notes. **Delete draft** discards it.
4. **Mark paid**: cash or bank transfer, and the day. This asks for your password or 2-step code if not confirmed
   recently. The payroll is then final, and the database refuses any change to it or its lines. If someone's
   advances changed since it was prepared, it asks you to prepare it again first.

**CSV** downloads the lines (hours, rate, pay, commission, bonus, deductions, advance, net, note).

## The books

| | Debit | Credit |
|---|---|---|
| An advance | Advances to staff (1160) | Cash or Bank |
| A paid payroll: pay + commission + bonuses − deductions | Wages and salaries (6050) | |
| Advances taken back | | Advances to staff |
| What was paid out | | Cash or Bank |

A voided advance or a draft payroll posts nothing. Neither can be dated in a month whose books are closed.

## Cash forecast

Books > Cash forecast lists **Salaries** on the last day of each month whose payroll isn't paid yet: monthly
salaries, plus hourly pay estimated from the last 30 days' hours.

## Rules the database keeps

- Pay is monthly or hourly and more than 0. Advances are more than 0, paid by cash or bank transfer, and need a
  reason to void.
- A payroll month is unique (YYYY-MM). Paid means it has a pay date and method.
- On each line, net = pay + commission + bonus − deductions − advance, and nothing is negative.
- Paid payrolls and their lines never change. Advances never change and are only voided once.

## Code

- `prisma/models/payroll.prisma`; migrations `20261226140000_payroll` (tables, rules, accounts 1160 and 6050) and
  `20261226140100_payroll_closed_months`.
- `lib/payroll-math.ts` (the arithmetic), `lib/payroll.ts` (reads and writes, `upcomingPayroll` for the forecast).
- `lib/accounting.ts`: `staffAdvancePosting`, `payrollPosting`. `lib/accounting-sync.ts`, `lib/cash-forecast-server.ts`.
- `app/api/admin/payroll/route.ts`, `app/admin/payroll/`, `components/admin-payroll.tsx`.
- Tests: `tests/payroll.test.ts`, `tests/db/payroll.dbtest.ts`.
