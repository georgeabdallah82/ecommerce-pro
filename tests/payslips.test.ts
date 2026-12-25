import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { payslipEmail, payslipRows, type Payslip } from '@/lib/payslips'

// Payslips (docs/payslips-2026-12.md): the rows a payslip shows, and its email.
const base: Payslip = { id: 'l1', runId: 'r1', shop: 'Yalla Haul', currency: 'USD', month: '2026-11', monthLabel: 'November 2026', paid: true, paidOn: '2026-12-01', method: 'BANK_TRANSFER',
  name: 'Rami <b>', email: 'rami@example.com', kind: 'MONTHLY', minutes: 0, rate: 0, base: 60000, commission: 2500, bonus: 5000, deductions: 1000, advance: 15000, gross: 66500, net: 51500, note: null }

describe('payslips', () => {
  it('a salary with commission, bonus, deductions and an advance', () => {
    assert.deepEqual(payslipRows(base).map(r => [r.label, r.amount, !!r.minus]), [
      ['Salary', 60000, false], ['Till commission', 2500, false], ['Bonus', 5000, false], ['Deductions', 1000, true],
      ['Pay for the month', 66500, false], ['Advance taken back', 15000, true], ['Net pay', 51500, false],
    ])
  })

  it('hourly pay shows the hours and rate; empty extras are left out', () => {
    const rows = payslipRows({ ...base, kind: 'HOURLY', minutes: 125, rate: 500, base: 1042, commission: 0, bonus: 0, deductions: 0, advance: 0, gross: 1042, net: 1042 })
    assert.deepEqual(rows.map(r => r.label), ['Hours: 2h 05m x USD 5.00', 'Pay for the month', 'Net pay'])
  })

  it('the email has every row, says when and how it was paid, and escapes names in the HTML', () => {
    const m = payslipEmail({ ...base, note: 'Eid bonus' })
    assert.equal(m.subject, 'Your payslip for November 2026, Yalla Haul')
    assert.match(m.text, /Paid on 2026-12-01 by bank transfer\./)
    assert.match(m.text, /Advance taken back: -USD 150\.00\nNet pay: USD 515\.00/)
    assert.match(m.text, /Note: Eid bonus/)
    assert.match(m.html, /Hello Rami &lt;b&gt;,/)
    assert.doesNotMatch(m.html, /<b>/)
  })
})
