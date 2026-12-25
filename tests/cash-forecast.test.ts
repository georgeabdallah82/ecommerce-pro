import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildForecast, monthlyDates, weekStart } from '@/lib/cash-forecast'

// The cash forecast's arithmetic (docs/cash-forecast-2026-12.md).
describe('the cash forecast', () => {
  it('weeks start on Monday; the first is this week', () => {
    assert.equal(weekStart('2026-12-25'), '2026-12-21') // a Friday
    assert.equal(weekStart('2026-12-21'), '2026-12-21') // a Monday
    assert.equal(weekStart('2026-12-27'), '2026-12-21') // a Sunday
  })
  it('in and out by week, cash at the end of each, the lowest point', () => {
    const f = buildForecast('2026-12-25', 10000, [
      { date: '2026-12-28', amount: 5000, label: 'A', kind: 'customer' },
      { date: '2027-01-20', amount: 2000, label: 'B', kind: 'repeat' },
    ], [
      { date: '2026-12-29', amount: 12000, label: 'Rent', kind: 'cost' },
      { date: '2027-01-06', amount: 8000, label: 'Bill', kind: 'bill' },
    ], 6)
    assert.deepEqual(f.weeks.map(w => [w.start, w.in, w.out, w.closing]), [
      ['2026-12-21', 0, 0, 10000], ['2026-12-28', 5000, 12000, 3000], ['2027-01-04', 0, 8000, -5000],
      ['2027-01-11', 0, 0, -5000], ['2027-01-18', 2000, 0, -3000], ['2027-01-25', 0, 0, -3000],
    ])
    assert.deepEqual(f.lowest, { start: '2027-01-04', closing: -5000 })
    assert.deepEqual([f.totalIn, f.totalOut], [7000, 20000])
  })
  it('late amounts count in the first week, marked late; beyond the weeks shown, left out', () => {
    const f = buildForecast('2026-12-25', 0, [{ date: '2026-11-01', amount: 3000, label: 'Late payer', kind: 'customer', late: true }, { date: '2027-12-01', amount: 999, label: 'Far', kind: 'customer' }], [{ date: '2026-12-01', amount: 1000, label: 'Old bill', kind: 'bill' }], 4)
    assert.deepEqual([f.weeks[0].in, f.weeks[0].out], [3000, 1000])
    assert.ok(f.weeks[0].items.every(i => i.late))
    assert.equal(f.totalIn, 3000)
  })
  it('running costs on their day each month (the last day in a shorter month), up to their end', () => {
    assert.deepEqual(monthlyDates('2026-01-31', null, '2027-01-01', '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
    assert.deepEqual(monthlyDates('2026-06-05', '2027-02-10', '2026-12-25', '2027-06-30'), ['2027-01-05', '2027-02-05'])
  })
})
