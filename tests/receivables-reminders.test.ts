import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { DEFAULT_REMINDER_SETTINGS, parseReminderSettings, reminderDue } from '@/lib/receivables-reminders'

// Automatic overdue reminders (docs/receivables-reminders-2026-12.md).
const on = { on: true, afterDays: 3, everyDays: 7, max: 3 }
const now = new Date('2026-12-25T06:00:00Z')
const p = (o: Partial<Parameters<typeof reminderDue>[0]> = {}) => ({ overdueDays: 10, lastReminderAt: null, autoSinceOldestDue: 0, remindersOff: false, hasEmail: true, ...o })
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)

describe('the settings', () => {
  it('off by default; anything missing or out of range falls back', () => {
    assert.deepEqual(parseReminderSettings(null), DEFAULT_REMINDER_SETTINGS)
    assert.equal(DEFAULT_REMINDER_SETTINGS.on, false)
    assert.deepEqual(parseReminderSettings('{"on":true,"afterDays":0,"everyDays":99,"max":2}'), { on: true, afterDays: 3, everyDays: 7, max: 2 })
    assert.deepEqual(parseReminderSettings('not json'), DEFAULT_REMINDER_SETTINGS)
    assert.equal(parseReminderSettings('{"on":"yes"}').on, false)
  })
})

describe('who is reminded today', () => {
  it('overdue long enough, not reminded lately, under the most: yes', () => assert.equal(reminderDue(p(), on, now).due, true))
  it('turned off, off for this customer, no email: no, and says why', () => {
    assert.equal(reminderDue(p(), { ...on, on: false }, now).why, 'Automatic reminders are off')
    assert.equal(reminderDue(p({ remindersOff: true }), on, now).why, 'Off for this customer')
    assert.equal(reminderDue(p({ hasEmail: false }), on, now).why, 'No email address')
  })
  it('not overdue long enough yet', () => {
    assert.match(reminderDue(p({ overdueDays: 2 }), on, now).why, /Overdue 2 days; the first goes at 3/)
    assert.equal(reminderDue(p({ overdueDays: 0 }), on, now).why, 'Nothing overdue')
    assert.equal(reminderDue(p({ overdueDays: 3 }), on, now).due, true)
  })
  it('waits the gap after any reminder, by hand or automatic (a couple of hours early is fine: the run time moves)', () => {
    assert.match(reminderDue(p({ lastReminderAt: daysAgo(6) }), on, now).why, /^Reminded on /)
    assert.equal(reminderDue(p({ lastReminderAt: new Date(now.getTime() - 7 * 86_400_000 + 3_600_000) }), on, now).due, true)
  })
  it('stops at the most for the same overdue amount', () => {
    assert.match(reminderDue(p({ autoSinceOldestDue: 3 }), on, now).why, /Sent 3 already/)
    assert.equal(reminderDue(p({ autoSinceOldestDue: 2 }), on, now).due, true)
  })
  it('runs in the daily job; the API takes the settings and the per-customer switch', () => {
    assert.match(readFileSync('app/api/internal/daily/route.ts', 'utf8'), /const accountReminders = await runAutomaticReminders\(now, site\)/)
    const route = readFileSync('app/api/admin/receivables/route.ts', 'utf8')
    assert.match(route, /case 'reminder-settings': return json\(\{ autoReminders: await saveReminderSettings\(actor, body\) \}/)
    assert.match(route, /case 'reminders-off': return json\(await setCustomerRemindersOff\(actor, body\.userId, body\.off\)/)
  })
})
