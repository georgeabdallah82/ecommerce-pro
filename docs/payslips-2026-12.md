# Payslips (December 2026)

Every line of a payroll (docs/payroll-2026-12.md) now has a payslip: printable, saved as a PDF from the browser,
emailed if you want, and visible to the staff member it is for.

## On a payroll

Admin > Finance > Payroll > a month:
- Each person has a **Payslip** link. It opens the payslip with **Print or save as PDF**. A draft's payslip says
  "Draft, not paid yet: the amounts can still change".
- On a paid payroll, **Email payslips** sends every staff member with an email address their own payslip, and each
  line has its own **Email** button. The line then shows "Emailed 25 Dec". People without an address are named in the
  message so you can hand theirs over printed. Sending again sends another copy. Only someone who manages payroll
  (`payroll.manage`) can email them; drafts are never emailed.

## What a payslip shows

The shop's name, address and phone; the staff member; the month; when and how it was paid; and:

- Salary, or the hours clocked x the hourly rate
- Till commission, bonus and deductions (each only when there is one)
- **Pay for the month**
- Advance taken back (when there is one)
- **Net pay**
- The note on their line, if any

## Staff see their own

**My profile > My payslips** (`/admin/payslips`) lists the signed-in staff member's payslips from **paid** payrolls,
newest first. They can open and print each one. They can't see drafts, and they can't open anyone else's: a payslip
that isn't theirs reads "not found". People with `payroll.view` (the owner and admins) can open any payslip.

## How it's built

`lib/payslips.ts` (who may see a payslip, its rows, its email, sending), `app/admin/payslips` (the list and the
printable page), `email-payslips` on `app/api/admin/payroll`. Each email sent is in the activity log
(`payroll.payslip_emailed`). Nothing new is stored: a payslip is read from the payroll line.
