// Payroll, the arithmetic (docs/payroll-2026-12.md). No database here.
//
// One person's pay for a month:
//   base        the monthly salary, or the minutes clocked x the hourly rate (rounded to the cent)
//   + commission their till commission for the month (Staff time), when it is part of their pay
//   + bonus, - deductions   added by the owner before paying (deductions never more than the pay)
//   - advance   what they still owe from advances, taken back up to what is left of the pay
//   = net       what they are paid

export const PAY_KINDS = ['MONTHLY', 'HOURLY'] as const
export type PayKind = (typeof PAY_KINDS)[number]
export const PAY_METHODS = ['CASH', 'BANK_TRANSFER'] as const
export const PAY_METHOD_LABELS: Record<(typeof PAY_METHODS)[number], string> = { CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' }

export type PayLine = { base: number; rate: number; minutes: number; commission: number; bonus: number; deductions: number; advance: number; net: number }

export function payLine(p: { kind: PayKind; amount: number; includeCommission: boolean; minutes: number; commission: number; outstanding: number; bonus?: number; deductions?: number }): PayLine {
  const base = p.kind === 'MONTHLY' ? p.amount : Math.round(p.minutes * p.amount / 60)
  const commission = p.includeCommission ? Math.max(0, p.commission) : 0
  const bonus = Math.max(0, p.bonus ?? 0)
  const gross = base + commission + bonus
  const deductions = Math.min(Math.max(0, p.deductions ?? 0), gross)
  const advance = Math.min(Math.max(0, p.outstanding), gross - deductions)
  return { base, rate: p.kind === 'HOURLY' ? p.amount : 0, minutes: p.minutes, commission, bonus, deductions, advance, net: gross - deductions - advance }
}

// [first day, first day of the next month) for YYYY-MM, in UTC.
export function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number)
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) }
}
export const validMonth = (v: unknown) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
export const monthLabel = (month: string) => monthRange(month).from.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
