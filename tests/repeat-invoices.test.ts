import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { catchUpDate, nextRepeatDate } from '@/lib/repeat-invoices'

// Repeat invoices (docs/repeat-invoices-2026-12.md).
const d = (s: string) => new Date(`${s}T00:00:00Z`)
const ymd = (x: Date) => x.toISOString().slice(0, 10)

describe('the next date', () => {
  it('every 1, 3, 6 or 12 months, on the same day', () => {
    assert.equal(ymd(nextRepeatDate(d('2026-12-15'), 1, 15)), '2027-01-15')
    assert.equal(ymd(nextRepeatDate(d('2026-11-28'), 3, 28)), '2027-02-28')
    assert.equal(ymd(nextRepeatDate(d('2026-08-01'), 6, 1)), '2027-02-01')
    assert.equal(ymd(nextRepeatDate(d('2026-12-05'), 12, 5)), '2027-12-05')
  })
  it('a paused one resumed late picks up on the next scheduled day from today', () => {
    assert.equal(ymd(catchUpDate(d('2026-09-10'), 1, 10, d('2026-12-24'))), '2027-01-10')
    assert.equal(ymd(catchUpDate(d('2026-12-24'), 1, 24, d('2026-12-24'))), '2026-12-24')
    assert.equal(ymd(catchUpDate(d('2026-01-03'), 3, 3, d('2026-12-24'))), '2027-01-03')
  })
  it('the morning job issues them before the reminders run', () => {
    const daily = readFileSync('app/api/internal/daily/route.ts', 'utf8')
    assert.ok(daily.indexOf('issueDueRepeatInvoices(now, site)') > 0)
    assert.ok(daily.indexOf('issueDueRepeatInvoices(now, site)') < daily.indexOf('runAutomaticReminders(now, site)'))
  })
})
