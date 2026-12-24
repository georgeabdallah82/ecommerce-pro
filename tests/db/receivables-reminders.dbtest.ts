import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { guardWrites } from './guard'

// Automatic overdue reminders on a real PostgreSQL, with the email provider stubbed
// (docs/receivables-reminders-2026-12.md).
//   NEON_DATABASE_URL=postgresql://… npx tsx --test "tests/db/*.dbtest.ts"
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || ''
if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('tests/db needs NEON_DATABASE_URL (or DATABASE_URL) pointing at a throwaway PostgreSQL')
process.env.NEON_DATABASE_URL = url
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'

const stamp = `REM${Date.now()}`
const SITE = 'https://shop.example.com'
let db: any, ar: typeof import('@/lib/receivables-server'), rem: typeof import('@/lib/receivables-reminders'), access: typeof import('@/lib/invoice-access')
let actor: { id: string }
let savedSetting: any = null
const realFetch = globalThis.fetch
const outbox: Array<{ to: string; subject: string; text: string }> = []
let n = 0

const DAY = 86_400_000
const newCustomer = async (email = `${stamp.toLowerCase()}${++n}@example.com`) => (await db.user.create({ data: { email, name: `Late Payer ${n}`, role: 'CUSTOMER', passwordHash: 'x' } })).id as string
// An invoice that fell due `daysAgo` days before `now`.
const overdueInvoice = async (userId: string, cents: number, now: Date, daysAgo: number) => {
  const due = new Date(now.getTime() - daysAgo * DAY).toISOString().slice(0, 10)
  const issued = new Date(now.getTime() - (daysAgo + 30) * DAY).toISOString().slice(0, 10)
  return (await ar.createInvoice(actor, { userId, issuedOn: issued, dueOn: due, lines: [{ description: 'Boxes', quantity: 1, unitPrice: cents }] })).invoice
}
const settings = (s: Record<string, unknown>) => rem.saveReminderSettings(actor, { on: true, afterDays: 3, everyDays: 7, max: 2, ...s })
const autoMarks = (userId: string) => db.auditLog.count({ where: { action: 'receivables.reminder_sent', entityId: userId } })

before(async () => {
  ;({ db } = await import('@/lib/prisma'))
  db = guardWrites(db)
  ar = await import('@/lib/receivables-server'); rem = await import('@/lib/receivables-reminders'); access = await import('@/lib/invoice-access')
  actor = { id: (await db.user.create({ data: { email: `${stamp.toLowerCase()}@example.com`, name: 'Reminders test', role: 'ADMIN', passwordHash: 'x' } })).id }
  savedSetting = await db.setting.findUnique({ where: { key: rem.REMINDER_SETTINGS_KEY } })
  process.env.RESEND_API_KEY = 're_test_not_a_real_key'; process.env.EMAIL_FROM = 'Shop <shop@example.com>'
  globalThis.fetch = (async (input: any, init?: any) => {
    const href = String(input?.url ?? input)
    if (href.includes('resend.com')) { const b = JSON.parse(String(init.body)); outbox.push({ to: b.to, subject: b.subject, text: b.text }); return new Response(JSON.stringify({ id: `em_${outbox.length}` }), { status: 200, headers: { 'content-type': 'application/json' } }) }
    return realFetch(input, init)
  }) as typeof fetch
})

after(async () => {
  globalThis.fetch = realFetch; delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM
  if (savedSetting) await db.setting.update({ where: { key: savedSetting.key }, data: { value: savedSetting.value } })
  else await db.setting.deleteMany({ where: { key: rem.REMINDER_SETTINGS_KEY } })
  await db.$disconnect?.()
})

describe('automatic reminders', () => {
  it('off: nothing is sent', async () => {
    const now = new Date()
    const userId = await newCustomer()
    await overdueInvoice(userId, 5000, now, 10)
    await rem.saveReminderSettings(actor, { on: false, afterDays: 3, everyDays: 7, max: 2 })
    const r = await rem.runAutomaticReminders(now, SITE, [userId])
    assert.equal(r.sent, 0)
    assert.match(r.note, /Turned off/)
  })

  it('on: the overdue customer gets one email listing the invoice and its pay link; the next run waits', async () => {
    const now = new Date()
    const userId = await newCustomer()
    const inv = await overdueInvoice(userId, 5000, now, 10)
    await settings({})
    outbox.length = 0
    const r = await rem.runAutomaticReminders(now, SITE, [userId])
    assert.equal(r.sent, 1)
    assert.equal(outbox.length, 1)
    assert.match(outbox[0].subject, /^Payment reminder from /)
    assert.match(outbox[0].text, new RegExp(`Invoice ${inv.number}: USD 50\\.00 was due on`))
    assert.ok(outbox[0].text.includes(`${SITE}/bill/${inv.id}/${access.invoiceViewToken(inv.id)}`), 'the pay link')
    const mark = await db.auditLog.findFirst({ where: { action: 'receivables.reminder_sent', entityId: userId } })
    assert.equal(JSON.parse(mark.metadataJson).auto, true)
    assert.equal((await rem.runAutomaticReminders(now, SITE, [userId])).sent, 0, 'not again the same day')
    assert.equal((await rem.runAutomaticReminders(new Date(now.getTime() + 3 * DAY), SITE, [userId])).sent, 0, 'not within the gap')
    assert.equal((await rem.runAutomaticReminders(new Date(now.getTime() + 7 * DAY), SITE, [userId])).sent, 1, 'again after the gap')
    assert.equal((await rem.runAutomaticReminders(new Date(now.getTime() + 14 * DAY), SITE, [userId])).sent, 0, 'at most max for the same overdue amount')
    assert.equal(await autoMarks(userId), 2)
  })

  it('not yet: overdue fewer days than the first reminder waits for; a link turned off is not in the email', async () => {
    const now = new Date()
    const userId = await newCustomer()
    const inv = await overdueInvoice(userId, 3000, now, 1)
    await settings({ afterDays: 3 })
    assert.equal((await rem.runAutomaticReminders(now, SITE, [userId])).sent, 0)
    const { setInvoiceLink } = await import('@/lib/invoice-online')
    await setInvoiceLink(actor, inv.id, { on: false })
    outbox.length = 0
    assert.equal((await rem.runAutomaticReminders(new Date(now.getTime() + 3 * DAY), SITE, [userId])).sent, 1)
    assert.ok(!outbox[0].text.includes('/bill/'), 'no link while it is off')
  })

  it('a reminder sent by hand counts; off for one customer; no email address', async () => {
    const now = new Date()
    const a = await newCustomer(); await overdueInvoice(a, 1000, now, 10)
    const b = await newCustomer(); await overdueInvoice(b, 1000, now, 10)
    const c = await newCustomer(`${stamp.toLowerCase()}c@phone.invalid`); await overdueInvoice(c, 1000, now, 10)
    await settings({})
    await ar.sendReminder(actor, a)
    await rem.setCustomerRemindersOff(actor, b, true)
    outbox.length = 0
    const r = await rem.runAutomaticReminders(now, SITE, [a, b, c])
    assert.equal(r.sent, 0)
    assert.equal(outbox.length, 0)
    const status = await rem.reminderStatusFor(b, now)
    assert.equal(status.off, true)
    assert.equal(status.next, 'Off for this customer')
    await rem.setCustomerRemindersOff(actor, b, false)
    assert.equal((await rem.reminderStatusFor(b, now)).next, 'In the next daily run')
  })

  it('email not set up: nothing counts, the next run tries again', async () => {
    const now = new Date()
    const userId = await newCustomer()
    await overdueInvoice(userId, 2000, now, 10)
    await settings({})
    delete process.env.RESEND_API_KEY
    try {
      const r = await rem.runAutomaticReminders(now, SITE, [userId])
      assert.equal(r.sent, 0)
      assert.match(r.note, /Email is not set up/)
      assert.equal(await autoMarks(userId), 0)
    } finally { process.env.RESEND_API_KEY = 're_test_not_a_real_key' }
    assert.equal((await rem.runAutomaticReminders(now, SITE, [userId])).sent, 1)
  })

  it('settings are checked', async () => {
    await assert.rejects(rem.saveReminderSettings(actor, { on: true, afterDays: 0, everyDays: 7, max: 2 }), /Days after the due date/)
    await assert.rejects(rem.saveReminderSettings(actor, { on: true, afterDays: 3, everyDays: 1, max: 2 }), /Days between reminders/)
    await assert.rejects(rem.saveReminderSettings(actor, { on: true, afterDays: 3, everyDays: 7, max: 11 }), /The most reminders/)
  })
})
