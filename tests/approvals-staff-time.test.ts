import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { needsApproval } from '@/lib/approvals'
import { commission, hoursLabel, minutesInRange, readRates, summarizeHours } from '@/lib/staff-time-math'
import { ROLE_PERMISSIONS } from '@/lib/permissions'
import { cleanPermissions } from '@/lib/staff-roles'

// Approvals and staff time (docs/erp-approvals-staff-time-2026-12.md).
describe('when an action needs approval', () => {
  const on = (threshold: number) => ({ enabled: true, threshold })
  it('money rules: from the limit up; off or no rule: never', () => {
    assert.equal(needsApproval(on(10000), 'refund', 9999), false)
    assert.equal(needsApproval(on(10000), 'refund', 10000), true)
    assert.equal(needsApproval({ enabled: false, threshold: 0 }, 'refund', 999999), false)
    assert.equal(needsApproval(null, 'supplier_payment', 999999), false)
  })
  it('price cuts: by percent of the old price; raising a price never needs it', () => {
    assert.equal(needsApproval(on(20), 'price_cut', 800, 1000), true)
    assert.equal(needsApproval(on(20), 'price_cut', 801, 1000), false)
    assert.equal(needsApproval(on(20), 'price_cut', 1200, 1000), false)
    assert.equal(needsApproval(on(20), 'price_cut', 0, 0), false)
  })
})

describe('staff time arithmetic', () => {
  const now = new Date('2026-12-24T18:00:00Z')
  it('counts only the minutes inside the dates; an open stint up to now', () => {
    const from = new Date('2026-12-24T00:00:00Z'), to = new Date('2026-12-25T00:00:00Z')
    assert.equal(minutesInRange({ id: 'a', userId: 'u', clockIn: '2026-12-23T22:00:00Z', clockOut: '2026-12-24T02:00:00Z' }, from, to, now), 120)
    assert.equal(minutesInRange({ id: 'b', userId: 'u', clockIn: '2026-12-24T09:00:00Z', clockOut: null }, from, to, now), 540)
  })
  it('sums per person, counts days, flags very long stints and who is in', () => {
    const r = summarizeHours([
      { id: '1', userId: 'u', clockIn: '2026-12-01T09:00:00Z', clockOut: '2026-12-01T17:30:00Z' },
      { id: '2', userId: 'u', clockIn: '2026-12-02T09:00:00Z', clockOut: '2026-12-03T09:00:00Z' },
      { id: '3', userId: 'v', clockIn: '2026-12-24T09:00:00Z', clockOut: null },
    ], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-25T00:00:00Z'), now).get('u')!
    assert.deepEqual(r, { minutes: 510 + 1440, days: 2, long: 1, open: false })
    assert.equal(hoursLabel(1950), '32h 30m')
  })
  it('commission: rate in hundredths of a percent, on sales less refunds, never below zero; bad rates dropped', () => {
    assert.deepEqual(commission(100000, 20000, 250), { base: 80000, amount: 2000 })
    assert.deepEqual(commission(1000, 5000, 250), { base: 0, amount: 0 })
    assert.deepEqual(readRates(JSON.stringify({ u1: 250, u2: 99999, 'bad key!': 100, u3: -1 })), { u1: 250 })
  })
})

describe('wiring and protection', () => {
  it('every admin refund path, supplier payments, purchase orders and price changes go through the gate inside their transaction', () => {
    for (const f of ['app/api/admin/orders/route.ts', 'app/api/admin/refunds/route.ts', 'app/api/admin/returns/route.ts', 'app/api/admin/returns/[id]/route.ts', 'app/api/admin/order-edits/[id]/route.ts']) {
      const src = readFileSync(f, 'utf8')
      const gate = src.indexOf("approvalGate(tx, actor, { kind: 'refund'")
      assert.ok(gate > 0, f)
      assert.ok(src.indexOf('paymentTransaction.create', gate) > gate, `${f}: the gate comes before the refund is written`)
    }
    assert.match(readFileSync('lib/payables-server.ts', 'utf8'), /approvalGate\(tx, actor, \{ kind: 'supplier_payment'/)
    assert.match(readFileSync('app/api/admin/purchase-orders/[id]/route.ts', 'utf8'), /approvalGate\(tx, actor, \{ kind: 'purchase_order'/)
    assert.match(readFileSync('app/api/admin/products/[id]/route.ts', 'utf8'), /approvalGate\(tx,actor,\{kind:'price_cut'/)
    assert.match(readFileSync('app/api/admin/products/prices/route.ts', 'utf8'), /approvalGateMany\(tx, actor/)
  })
  it('the database enforces the rules on every path, and keeps requests honest', () => {
    const sql = readFileSync('prisma/migrations/20261224142140_erp_approvals_time/migration.sql', 'utf8')
    assert.match(sql, /BEFORE INSERT ON "PaymentTransaction"/)
    assert.match(sql, /BEFORE INSERT ON "SupplierPayment"/)
    assert.match(sql, /BEFORE INSERT OR UPDATE OF "status" ON "PurchaseOrder"/)
    assert.match(sql, /BEFORE UPDATE OF "basePrice" ON "Product"/)
    assert.match(sql, /CHECK \("decidedById" IS NULL OR "decidedById" <> "requestedById"\)/)
    assert.match(sql, /CREATE UNIQUE INDEX "TimeEntry_one_open" ON "TimeEntry"\("userId"\) WHERE "clockOut" IS NULL/)
    assert.match(sql, /\('refund', 0, false, now\(\)\), \('supplier_payment', 0, false, now\(\)\)/, 'every rule ships switched off')
  })
  it('deciding, correcting hours and setting rates need a fresh sign-in; the limits are the owner\'s', () => {
    const a = readFileSync('app/api/admin/approvals/route.ts', 'utf8')
    assert.match(a, /requirePermission\('approvals\.decide'\)\s*\n\s*await assertRecentSignIn\(actor\)/)
    assert.match(a, /requirePermission\('approvals\.rules'\)\s*\n\s*await assertRecentSignIn\(owner\)/)
    assert.match(readFileSync('app/api/admin/staff-time/route.ts', 'utf8'), /requirePermission\('staffTime\.manage'\)\s*\n\s*await assertRecentSignIn\(manager\)/)
    assert.ok(ROLE_PERMISSIONS.SUPER_ADMIN.includes('approvals.rules') && !ROLE_PERMISSIONS.ADMIN.includes('approvals.rules') && !ROLE_PERMISSIONS.MANAGER.includes('approvals.rules'))
    assert.ok(ROLE_PERMISSIONS.MANAGER.includes('approvals.decide') && ROLE_PERMISSIONS.MANAGER.includes('staffTime.manage'))
    assert.ok(!ROLE_PERMISSIONS.SUPPORT.includes('approvals.decide'))
    assert.deepEqual(cleanPermissions(['approvals.rules', 'approvals.decide']), ['approvals.decide'])
  })
})
