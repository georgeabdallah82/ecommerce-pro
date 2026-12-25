import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { monthKey, ordinal, parseStatementSettings, statementLines, statementsDue } from '@/lib/monthly-statements'

describe('monthly statements', () => {
  it('settings: off by default, the day 1 to 28 only', () => {
    assert.deepEqual(parseStatementSettings(null), { on: false, day: 1 })
    assert.deepEqual(parseStatementSettings('{"on":true,"day":15}'), { on: true, day: 15 })
    assert.deepEqual(parseStatementSettings('{"on":true,"day":31}'), { on: true, day: 1 })
    assert.deepEqual(parseStatementSettings('not json'), { on: false, day: 1 })
  })

  it('due from the chosen day to the end of the month, so a missed morning is caught up', () => {
    const at = (d: string) => new Date(`${d}T06:00:00Z`)
    assert.equal(statementsDue({ on: false, day: 1 }, at('2026-12-05')).due, false)
    assert.equal(statementsDue({ on: true, day: 5 }, at('2026-12-04')).due, false)
    assert.equal(statementsDue({ on: true, day: 5 }, at('2026-12-05')).due, true)
    assert.equal(statementsDue({ on: true, day: 5 }, at('2026-12-31')).due, true)
    assert.equal(monthKey(at('2026-12-31')), '2026-12')
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '28th'])
  })

  it('the email says what is owed, what is overdue, each item with its link, and credit', () => {
    const lines = statementLines({ name: 'Rana', shop: 'Yalla Haul', currency: 'USD', month: 'December 2026', owed: 15000, overdue: 5000, credit: 0, items: [
      { label: 'Invoice INV-00012', at: '2026-11-01T00:00:00Z', dueOn: '2026-12-01T00:00:00Z', open: 5000, overdueDays: 4, link: 'https://shop/bill/x/y', lbp: null },
      { label: 'Invoice INV-00020', at: '2026-12-02T00:00:00Z', dueOn: '2027-01-01T00:00:00Z', open: 10000, overdueDays: 0, link: null, lbp: 'LBP 8,950,000' },
    ] })
    assert.equal(lines[0], 'Hello Rana,')
    assert.equal(lines[1], 'Here is your statement from Yalla Haul for December 2026.')
    assert.equal(lines[2], 'You owe USD 150.00, of which USD 50.00 is overdue.')
    assert.match(lines[3], /^Invoice INV-00012 \(1 Nov 2026\): USD 50\.00 was due on 1 Dec 2026, 4 days ago\. View and pay it here: https:\/\/shop\/bill\/x\/y$/)
    assert.match(lines[4], /^Invoice INV-00020 \(2 Dec 2026\): USD 100\.00 \(LBP 8,950,000\) due by 1 Jan 2027\.$/)
    const none = statementLines({ name: '', shop: 'S', currency: 'USD', month: 'M', owed: 100, overdue: 0, credit: 250, items: [] })
    assert.equal(none[0], 'Hello,')
    assert.equal(none[2], 'You owe USD 1.00, none of it overdue yet.')
    assert.ok(none.some(l => l.startsWith('You also have USD 2.50 in credit')))
  })

  it('offers paying the whole balance from the account page when a link is given', () => {
    const base = { name: 'Rana', shop: 'S', currency: 'USD', month: 'M', owed: 15000, overdue: 0, credit: 0, items: [] }
    const lines = statementLines({ ...base, payLink: 'https://shop/account/invoices#pay-balance' })
    assert.equal(lines[3], 'Pay all of it, USD 150.00, in one go from your account (sign in first): https://shop/account/invoices#pay-balance')
    assert.ok(!statementLines(base).some(l => l.startsWith('Pay all of it')))
  })
})
