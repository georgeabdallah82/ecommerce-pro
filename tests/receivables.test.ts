import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { daysOverdue, dueFrom, openItems, reminderLines, termsOf, whatsappLink, type EntryRow, type InvoiceRow } from '@/lib/receivables'
import { invoicePosting, isBalanced, writeOffPosting } from '@/lib/accounting'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS } from '@/lib/permissions'
import { PERMISSION_SECTIONS } from '@/lib/permission-groups'

// Customer receivables, the arithmetic and the wiring (docs/erp-receivables-2026-12.md).
const e = (id: string, type: string, amount: number, createdAt: string, invoiceId: string | null = null): EntryRow => ({ id, type, amount, createdAt, invoiceId })
const inv = (id: string, dueOn: string, voidedAt: string | null = null): InvoiceRow => ({ id, number: `INV-${id}`, dueOn, voidedAt })
const NOW = new Date('2026-12-24T12:00:00Z')

describe('what is still owed, and since when', () => {
  it('a sale on account is due its date plus the terms; payments pay the oldest charges first', () => {
    const r = openItems([e('a', 'CHARGE', 3000, '2026-10-01'), e('b', 'CHARGE', 5000, '2026-12-01'), e('p', 'PAYMENT', -4000, '2026-12-10')], [], 30, NOW)
    assert.deepEqual(r.items.map(i => [i.entryId, i.open]), [['b', 4000]])
    assert.equal(r.items[0].dueOn.slice(0, 10), '2026-12-31')
    assert.equal(r.overdue, 0)
    assert.equal(r.owed, 4000)
  })

  it('an invoice is due on its own due date, and the overdue amount is bucketed by days late', () => {
    const r = openItems([e('i1', 'CHARGE', 10000, '2026-09-01', 'x'), e('c', 'CHARGE', 2000, '2026-11-01')], [inv('x', '2026-09-15')], 30, NOW)
    const x = r.items.find(i => i.invoiceId === 'x')!
    assert.equal(x.invoiceNumber, 'INV-x')
    assert.equal(x.overdueDays, 100)
    assert.equal(r.buckets.over90, 10000)
    assert.equal(r.buckets.d30, 2000) // due 2026-12-01: 23 days late
    assert.equal(r.overdue, 12000)
    assert.equal(r.maxOverdueDays, 100)
    assert.equal(r.oldestDue!.slice(0, 10), '2026-09-15')
  })

  it('a voided invoice and the entry voiding it cancel each other and pay nothing else', () => {
    const entries = [e('old', 'CHARGE', 2000, '2026-11-01'), e('i', 'CHARGE', 9000, '2026-12-01', 'v'), e('void', 'ADJUSTMENT', -9000, '2026-12-02', 'v')]
    const r = openItems(entries, [inv('v', '2026-12-31', '2026-12-02')], 30, NOW)
    assert.deepEqual(r.items.map(i => [i.entryId, i.open]), [['old', 2000]])
  })

  it('a write-off and a return take money off like a payment', () => {
    const r = openItems([e('a', 'CHARGE', 5000, '2026-10-01'), e('r', 'REFUND', -1000, '2026-10-05'), e('w', 'WRITE_OFF', -4000, '2026-12-20')], [], 30, NOW)
    assert.equal(r.owed, 0)
    assert.equal(r.items.length, 0)
  })

  it('more paid than owed is credit, used by the next charge', () => {
    const r = openItems([e('p', 'PAYMENT', -3000, '2026-11-01'), e('a', 'CHARGE', 5000, '2026-11-02')], [], 0, NOW)
    assert.equal(r.items[0].open, 2000)
    assert.equal(r.credit, 0)
    assert.equal(openItems([e('p', 'PAYMENT', -3000, '2026-11-01')], [], 0, NOW).credit, 3000)
  })

  it('terms of 0 are due the same day; bad terms fall back to 30', () => {
    assert.equal(dueFrom('2026-12-10T18:00:00Z', 0).toISOString().slice(0, 10), '2026-12-10')
    assert.equal(termsOf(-1), 30); assert.equal(termsOf(400), 30); assert.equal(termsOf('7.5'), 30); assert.equal(termsOf(0), 0)
    assert.equal(daysOverdue('2026-12-24', NOW), 0)
    assert.equal(daysOverdue('2026-12-30', NOW), 0)
  })
})

describe('reminders', () => {
  it('says what is owed and overdue, with the shop name, and nothing that looks like a payment link', () => {
    const lines = reminderLines({ name: 'Rana Haddad', shop: 'Yalla Haul', currency: 'USD', owed: 12345, overdue: 2000, oldestDue: '2026-11-01T00:00:00.000Z' })
    assert.equal(lines[0], 'Hello Rana,')
    assert.match(lines.join(' '), /USD 123\.45/)
    assert.match(lines.join(' '), /USD 20\.00 of it is past due \(the oldest since 2026-11-01\)/)
    assert.doesNotMatch(lines.join(' '), /https?:/)
  })

  it('WhatsApp links get the country code for a local number, and none for a number that is too short', () => {
    assert.equal(whatsappLink('03 123 456', 'Hi', 'Lebanon'), 'https://wa.me/9613123456?text=Hi')
    assert.equal(whatsappLink('+961 70 123 456', 'a b', 'Lebanon'), 'https://wa.me/96170123456?text=a%20b')
    assert.equal(whatsappLink('12', 'Hi'), null)
    assert.equal(whatsappLink(null, 'Hi'), null)
  })
})

describe('the books', () => {
  it('an invoice debits what customers owe and credits sales; voided, it posts nothing on the void day', () => {
    const p = invoicePosting({ id: 'i', number: 'INV-00001', total: 5000, issuedOn: '2026-12-01', voidedAt: null })
    assert.deepEqual(p.lines, [{ account: 'receivable', debit: 5000 }, { account: 'sales', credit: 5000 }])
    assert.ok(isBalanced(p.lines))
    const v = invoicePosting({ id: 'i', number: 'INV-00001', total: 5000, issuedOn: '2026-12-01', voidedAt: '2026-12-05T10:00:00Z' })
    assert.deepEqual([v.documentKey, v.date, v.lines.length], ['invoice:i', '2026-12-05', 0])
  })

  it('a write-off is a bad debt', () => {
    const p = writeOffPosting({ id: 'w', amount: -2500, createdAt: '2026-12-20T09:00:00Z' })
    assert.deepEqual(p.lines, [{ account: 'bad_debts', debit: 2500 }, { account: 'receivable', credit: 2500 }])
    assert.equal(p.documentKey, 'writeoff:w')
  })
})

describe('who may do what', () => {
  it('owners and admins invoice and write off; a manager sees; support and editors do not', () => {
    assert.ok(ALL_PERMISSIONS.includes('receivables.view') && ALL_PERMISSIONS.includes('receivables.manage'))
    assert.ok(ROLE_PERMISSIONS.ADMIN.includes('receivables.manage'))
    assert.ok(ROLE_PERMISSIONS.MANAGER.includes('receivables.view') && !ROLE_PERMISSIONS.MANAGER.includes('receivables.manage'))
    assert.ok(!ROLE_PERMISSIONS.SUPPORT.includes('receivables.view') && !ROLE_PERMISSIONS.EDITOR.includes('receivables.view'))
    assert.ok(PERMISSION_SECTIONS.some(sec => sec.areas.some(a => a.view === 'receivables.view' && a.manage === 'receivables.manage')))
  })

  it('voiding and writing off ask for the password again; so does a correction on the customer page', () => {
    const route = readFileSync('app/api/admin/receivables/route.ts', 'utf8')
    for (const action of ['void-invoice', 'write-off']) assert.match(route, new RegExp(`case '${action}':\\s*\\n\\s*await assertRecentSignIn\\(actor\\)`))
    assert.match(route, /requirePermission\('receivables\.manage'\)/)
    assert.match(readFileSync('app/api/admin/receivables/[userId]/route.ts', 'utf8'), /requirePermission\('receivables\.view'\)/)
    assert.match(readFileSync('app/api/admin/customers/[id]/account/route.ts', 'utf8'), /action === 'adjust'\) \{[\s\S]{0,200}await assertRecentSignIn\(actor\)/)
  })

  it('the statement CSV goes through the formula-safe cell writer', () => {
    assert.match(readFileSync('app/api/admin/receivables/[userId]/route.ts', 'utf8'), /map\(csvCell\)/)
  })
})

describe('the migration', () => {
  const sql = readFileSync('prisma/migrations/20261224160000_erp_receivables/migration.sql', 'utf8')
  it('is additive: no drops, no column changes to existing data', () => {
    assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN)\b/i)
    assert.doesNotMatch(sql, /\bALTER\s+COLUMN\b/i)
    assert.doesNotMatch(sql, /^\s*(DELETE\s+FROM|UPDATE\s+")/im)
  })
  it('keeps invoices from being deleted or rewritten, and from closed months', () => {
    assert.match(sql, /CREATE TRIGGER "CustomerInvoice_keep_history" BEFORE UPDATE OR DELETE/)
    assert.match(sql, /CREATE TRIGGER "CustomerInvoiceLine_keep_history" BEFORE UPDATE OR DELETE/)
    assert.match(sql, /CREATE TRIGGER "CustomerInvoice_open_month" BEFORE INSERT/)
    assert.match(sql, /CREATE TRIGGER "CustomerAccountEntry_keep_money" BEFORE UPDATE/)
    // The closed-month rule keeps one branch per table (a CASE naming another table's column breaks every insert).
    const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION "refuse_closed_month"')).split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    assert.doesNotMatch(fn, /\bCASE\b/)
    assert.match(sql, /'acct_baddebts', '6500', 'Bad debts', 'EXPENSE', 'bad_debts'/)
  })
})
