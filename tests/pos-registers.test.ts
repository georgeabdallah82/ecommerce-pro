import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { centsToLbp, lbpDue, lbpToCents, primaryMethod, settleTenders } from '@/lib/pos-math'
import { parseLbpStep } from '@/lib/pos-fx'
import { differenceCents, parseTolerance } from '@/lib/pos-shift'
import { validPin } from '@/lib/pos-approval'
import { hasPermission } from '@/lib/permissions'
import { PERMISSION_SECTIONS } from '@/lib/permission-groups'

const read = (path: string) => readFileSync(path, 'utf8')

// Registers, shifts and Lebanese pounds at the till (docs/pos-registers-2026-12.md).
describe('pounds and dollars', () => {
  it('the owner\'s example: $20 paid with $10 cash and 900,000 LBP at 90,000 is exact', () => {
    const r = settleTenders(2000, [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 900_000 }], { rate: 90_000, lbpStep: 1000 })
    assert.deepEqual(r.tenders, [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 1000, lbp: 900_000 }])
    assert.equal(r.change, 0)
    assert.deepEqual(r.drawer, { usdIn: 1000, usdOut: 0, lbpIn: 900_000, lbpOut: 0 })
    assert.equal(r.rate, 90_000)
  })
  it('pounds count at the locked rate, rounded down to the cent; change in pounds rounded down to the note step', () => {
    const r = settleTenders(2000, [{ method: 'CASH', amount: 1000 }, { method: 'CASH_LBP', amount: 1_000_000 }], { rate: 89_500, lbpStep: 1000, changeCurrency: 'LBP' })
    // 1,000,000 / 89,500 = $11.173 -> 1117 cents; owed 1000; over 117 cents -> 104,715 LBP -> 104,000 LBP change.
    assert.equal(r.cashReceived, 2117); assert.equal(r.change, 117); assert.equal(r.changeLbp, 104_000)
    assert.deepEqual(r.drawer, { usdIn: 1000, usdOut: 0, lbpIn: 1_000_000, lbpOut: 104_000 })
    assert.equal(r.tenders.reduce((sum, t) => sum + t.amount, 0), 2000, 'the parts add up to the total exactly')
  })
  it('change in dollars when chosen, even when pounds were paid', () => {
    const r = settleTenders(2000, [{ method: 'CASH_LBP', amount: 2_000_000 }], { rate: 90_000, lbpStep: 1000, changeCurrency: 'USD' })
    assert.equal(r.change, 222); assert.equal(r.changeLbp, 0); assert.deepEqual(r.drawer, { usdIn: 0, usdOut: 222, lbpIn: 2_000_000, lbpOut: 0 })
  })
  it('up to half a note step short is accepted, more is refused', () => {
    // $20 at 89,500 is 1,790,000 LBP; 1,789,500 is 500 LBP short (half of a 1,000 step).
    const ok = settleTenders(2000, [{ method: 'CASH_LBP', amount: 1_789_500 }], { rate: 89_500, lbpStep: 1000 })
    assert.equal(ok.tenders.reduce((sum, t) => sum + t.amount, 0), 2000)
    assert.throws(() => settleTenders(2000, [{ method: 'CASH_LBP', amount: 1_780_000 }], { rate: 89_500, lbpStep: 1000 }), /short of the total/)
  })
  it('pounds without a rate are refused; card and transfer still cannot pass the total', () => {
    assert.throws(() => settleTenders(2000, [{ method: 'CASH_LBP', amount: 900_000 }], {}), /no exchange rate/)
    assert.throws(() => settleTenders(2000, [{ method: 'CARD', amount: 1500 }, { method: 'BANK_TRANSFER', amount: 600 }], { rate: 90_000 }), /more than the total/)
    assert.throws(() => settleTenders(2000, [{ method: 'CASH_LBP', amount: 3_000_000_000 }], { rate: 90_000 }), /too large/)
  })
  it('conversions: down when crediting pounds, up when asking for them', () => {
    assert.equal(lbpToCents(900_000, 89_500), 1005)
    assert.equal(centsToLbp(117, 89_500, 1000), 104_000)
    assert.equal(lbpDue(2000, 89_500, 1000), 1_790_000)
    assert.equal(lbpDue(2001, 89_500, 1000), 1_791_000)
  })
  it('an order paid mostly in pounds is a cash order', () => {
    assert.equal(primaryMethod([{ method: 'CASH_LBP', amount: 1500 }, { method: 'CARD', amount: 500 }]), 'CASH')
    assert.equal(primaryMethod([{ method: 'CASH', amount: 400 }, { method: 'CASH_LBP', amount: 400 }, { method: 'CARD', amount: 700 }]), 'CASH')
  })
})

describe('registers and approvals', () => {
  it('settings: the pound note step and the drawer tolerance', () => {
    assert.equal(parseLbpStep(undefined), 1000); assert.equal(parseLbpStep('5000'), 5000); assert.equal(parseLbpStep('0'), 1000)
    assert.equal(parseTolerance(undefined), 100); assert.equal(parseTolerance('250'), 250); assert.equal(parseTolerance('-1'), 100)
  })
  it('a drawer difference in both currencies, pounds at the recorded rate', () => {
    assert.equal(differenceCents(-500, 0, 89_500), -500)
    assert.equal(differenceCents(0, -895_000, 89_500), -1000)
    assert.equal(differenceCents(100, 89_500, 89_500), 200)
    assert.equal(differenceCents(100, 89_500, null), 100, 'no rate: pounds are not converted (and the report shows them apart)')
  })
  it('PINs: 4 to 8 digits, not all one digit, not a simple run', () => {
    assert.equal(validPin('482916'), '482916')
    for (const bad of ['123', '123456789', '1111', '1234', '98765', 'abcd', '']) assert.throws(() => validPin(bad), /PIN/, bad)
  })
  it('who may do what: approvals for owner, admins and managers; the rate for the owner only by default', () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] as const) assert.equal(hasPermission(role, 'pos.approve'), true, role)
    assert.equal(hasPermission('SUPER_ADMIN', 'pos.rates'), true)
    for (const role of ['ADMIN', 'MANAGER', 'SUPPORT', 'EDITOR'] as const) assert.equal(hasPermission(role, 'pos.rates'), false, role)
    const area = PERMISSION_SECTIONS.flatMap(s => s.areas).find(a => a.key === 'pos')
    assert.deepEqual(area?.extra?.map(e => e.permission), ['pos.discount', 'pos.approve', 'pos.rates'])
  })
  it('a sale locks the cashier\'s open shift inside its one transaction, and pounds need the rate the till showed', () => {
    const pos = read('lib/pos.ts')
    assert.match(pos, /\(\{ created: order, returned, issued \} = await db\.\$transaction\(async \(tx: any\) => \{[\s\S]*?const shift = await lockOpenShift\(tx, cashier\.id, terminalId\)[\s\S]*?posShiftId: shift\.id, lbpRate:/)
    assert.match(pos, /if \(usesLbp && \(!rate \|\| Math\.round\(Number\(input\.rate\)\) !== rate\.lbpPerUsd\)\)/)
    const shift = read('lib/pos-shift.ts')
    assert.match(shift, /tx\.posShift\.updateMany\(\{ where: \{ id: shift\.id, status: 'OPEN', cashierId, terminalId \}/)
    assert.match(shift, /if \(after\.expectedUsd !== before\.expectedUsd \|\| after\.expectedLbp !== before\.expectedLbp\) throw userError\('A sale was recorded while you were counting/)
  })
  it('money going out of the drawer needs approval; cash in does not', () => {
    assert.match(read('app/api/pos/shift/movement/route.ts'), /const needsApproval = type !== 'CASH_IN'/)
    assert.match(read('app/api/pos/shift/route.ts'), /if \(Math\.abs\(diffCents\) <= tolerance\) return null\s+const approver = await approverFor\(cashier, body\.approval\)/)
  })
  it('the database change is additive only', () => {
    const sql = read('prisma/migrations/20261212120000_pos_registers/migration.sql')
    assert.doesNotMatch(sql, /\bDROP\b|ALTER COLUMN/i)
  })
})
