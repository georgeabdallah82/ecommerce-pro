import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { monthLabel, monthRange, payLine, validMonth } from '@/lib/payroll-math'
import { isBalanced, net, payrollPosting, staffAdvancePosting } from '@/lib/accounting'

describe('payroll', () => {
  it('a salary, or the hours times the rate, plus commission and bonus, less deductions and advances', () => {
    assert.deepEqual(payLine({ kind: 'MONTHLY', amount: 60000, includeCommission: true, minutes: 9000, commission: 1250, outstanding: 0 }),
      { base: 60000, rate: 0, minutes: 9000, commission: 1250, bonus: 0, deductions: 0, advance: 0, net: 61250 })
    const h = payLine({ kind: 'HOURLY', amount: 500, includeCommission: false, minutes: 125, commission: 999, outstanding: 0 })
    assert.equal(h.base, 1042, '2h05m at 5.00, rounded to the cent')
    assert.equal(h.commission, 0, 'commission not part of their pay')
    const a = payLine({ kind: 'MONTHLY', amount: 50000, includeCommission: true, minutes: 0, commission: 0, outstanding: 20000, bonus: 5000, deductions: 2500 })
    assert.equal(a.advance, 20000)
    assert.equal(a.net, 50000 + 5000 - 2500 - 20000)
  })

  it('an advance bigger than the pay is taken back only up to the pay; the rest waits for next month', () => {
    const l = payLine({ kind: 'HOURLY', amount: 1000, includeCommission: true, minutes: 60, commission: 0, outstanding: 5000 })
    assert.equal(l.advance, 1000)
    assert.equal(l.net, 0)
    assert.equal(payLine({ kind: 'MONTHLY', amount: 1000, includeCommission: true, minutes: 0, commission: 0, outstanding: 0, deductions: 5000 }).deductions, 1000, 'deductions never more than the pay')
  })

  it('months', () => {
    assert.deepEqual(monthRange('2026-12'), { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2027-01-01T00:00:00Z') })
    assert.equal(monthLabel('2026-02'), 'February 2026')
    assert.ok(validMonth('2026-12') && !validMonth('2026-13') && !validMonth('26-12') && !validMonth(null))
  })

  it('the books: wages, advances taken back, money out; an advance is money out and owed back', () => {
    const p = payrollPosting({ id: 'r', month: '2026-12', method: 'BANK_TRANSFER', paidOn: '2026-12-31', lines: [
      { base: 60000, commission: 1000, bonus: 500, deductions: 1500, advance: 20000, net: 40000 },
      { base: 1042, commission: 0, bonus: 0, deductions: 0, advance: 0, net: 1042 },
    ] })
    assert.ok(isBalanced(p.lines))
    assert.deepEqual(Object.fromEntries(net(p.lines)), { wages: 61042, staff_advances: -20000, bank: -41042 })
    assert.deepEqual(payrollPosting({ id: 'r', month: '2026-12', method: null, paidOn: null, lines: [{ base: 1, commission: 0, bonus: 0, deductions: 0, advance: 0, net: 1 }] }).lines, [], 'a draft posts nothing')
    const a = staffAdvancePosting({ id: 'a', amount: 20000, method: 'CASH', paidOn: '2026-12-10', voidedAt: null })
    assert.deepEqual(Object.fromEntries(net(a.lines)), { staff_advances: 20000, cash: -20000 })
    assert.deepEqual(staffAdvancePosting({ id: 'a', amount: 20000, method: 'CASH', paidOn: '2026-12-10', voidedAt: '2026-12-11' }).lines, [])
  })
})
