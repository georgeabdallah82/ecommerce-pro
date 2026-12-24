import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { addMonths, assetPostings, monthEnd, schedule, standing, type AssetRow } from '@/lib/fixed-assets'
import { fromActuals, spread, sumTo, variance } from '@/lib/budgets'
import { isBalanced } from '@/lib/accounting'

// Budgets and fixed assets, the arithmetic and the wiring (docs/erp-budgets-assets-2026-12.md).
const asset = (o: Partial<AssetRow> = {}): AssetRow => ({ id: 'a1', number: 'FA-00001', name: 'Fridge', purchasedOn: '2026-01-15', cost: 120000, salvageValue: 0, usefulLifeMonths: 36, paidFrom: 'bank', disposedOn: null, disposalProceeds: null, disposalTo: null, voidedAt: null, ...o })

describe('depreciation', () => {
  it('straight line from the month after purchase; the last month takes the rounding', () => {
    const s = schedule(asset({ cost: 100000, salvageValue: 0, usefulLifeMonths: 3 }))
    assert.deepEqual(s.map(r => [r.month, r.amount, r.bookValue]), [['2026-02', 33333, 66667], ['2026-03', 33333, 33334], ['2026-04', 33334, 0]])
  })
  it('stops at the salvage value, and before the month it is sold', () => {
    const s = schedule(asset({ cost: 120000, salvageValue: 12000, usefulLifeMonths: 12 }))
    assert.equal(s[s.length - 1].bookValue, 12000)
    assert.equal(schedule(asset({ disposedOn: '2026-05-10' })).map(r => r.month).join(','), '2026-02,2026-03,2026-04')
  })
  it('where it stands: only months that have ended', () => {
    const st = standing(asset(), '2026-06-15')
    assert.deepEqual([st.accumulated, st.bookValue, st.monthly, st.monthsLeft, st.status], [4 * 3333, 120000 - 4 * 3333, 3333, 32, 'IN_USE'])
    assert.equal(standing(asset(), '2026-06-30').accumulated, 5 * 3333)
  })
  it('month helpers cross the year', () => {
    assert.equal(addMonths('2026-12', 1), '2027-01')
    assert.equal(monthEnd('2028-02'), '2028-02-29')
  })
})

describe('the books', () => {
  const keys = (ps: ReturnType<typeof assetPostings>) => ps.map(p => p.documentKey)
  it('bought: the asset against where the money came from; each ended month: depreciation', () => {
    const ps = assetPostings(asset({ paidFrom: 'supplier_costs' }), '2026-03-31')
    assert.deepEqual(keys(ps), ['asset:a1:buy', 'asset:a1:dep:2026-02', 'asset:a1:dep:2026-03'])
    assert.deepEqual(ps[0].lines, [{ account: 'fixed_assets', debit: 120000 }, { account: 'supplier_costs', credit: 120000 }])
    assert.deepEqual(ps[1].lines, [{ account: 'depreciation', debit: 3333 }, { account: 'accumulated_depreciation', credit: 3333 }])
    assert.equal(ps[1].date, '2026-02-28')
    assert.ok(ps.every(p => isBalanced(p.lines)))
  })
  it('sold for more than it is worth: a gain; scrapped: a loss; both balance', () => {
    const sold = assetPostings(asset({ disposedOn: '2026-04-10', disposalProceeds: 115000, disposalTo: 'bank' }), '2026-12-24')
    const d = sold.find(p => p.documentKey === 'asset:a1:dispose')!
    assert.deepEqual(d.lines, [{ account: 'accumulated_depreciation', debit: 6666 }, { account: 'bank', debit: 115000 }, { account: 'asset_disposal', credit: 1666 }, { account: 'fixed_assets', credit: 120000 }])
    assert.ok(isBalanced(d.lines))
    assert.equal(sold.filter(p => p.documentKey.includes(':dep:')).length, 2)
    const scrapped = assetPostings(asset({ disposedOn: '2026-04-10', disposalProceeds: 0, disposalTo: 'cash' }), '2026-12-24').find(p => p.documentKey.endsWith(':dispose'))!
    assert.deepEqual(scrapped.lines, [{ account: 'accumulated_depreciation', debit: 6666 }, { account: 'asset_disposal', debit: 113334 }, { account: 'fixed_assets', credit: 120000 }])
  })
  it('voided: every document it could have posted is empty, so all of it is reversed', () => {
    const ps = assetPostings(asset({ voidedAt: '2026-06-01', disposedOn: '2026-04-10', disposalProceeds: 0, disposalTo: 'cash' }), '2026-12-24')
    assert.ok(ps.every(p => p.lines.length === 0))
    assert.ok(keys(ps).includes('asset:a1:dep:2026-11') && keys(ps).includes('asset:a1:dispose'))
  })
})

describe('budgets', () => {
  it('a year spread evenly adds up exactly', () => {
    const m = spread(100001)
    assert.equal(m.reduce((n, x) => n + x, 0), 100001)
    assert.deepEqual([m[0], m[11]], [8334, 8333])
  })
  it('from last year: changed by a percentage, whole dollars, never below zero', () => {
    assert.deepEqual(fromActuals([10049, 0, -500], 10), [11100, 0, 0])
  })
  it('income above budget is good; expenses above budget are not', () => {
    assert.deepEqual(variance('INCOME', 1000, 1200), { diff: 200, good: true, used: 120 })
    assert.deepEqual(variance('EXPENSE', 1000, 1200), { diff: 200, good: false, used: 120 })
    assert.equal(variance('EXPENSE', 0, 5).used, null)
    assert.equal(sumTo([1, 2, 3, 4], 2), 3)
  })
})

describe('wiring and rules', () => {
  it('assets post to the books in the posting run, with stale months reversed', () => {
    const sync = readFileSync('lib/accounting-sync.ts', 'utf8')
    assert.match(sync, /assets\.flatMap\(a => assetPostings\(a\)\)/)
    assert.match(sync, /staleAssets/)
  })
  it('asset writes need a recent sign-in; budgets need accounting.manage', () => {
    const route = readFileSync('app/api/admin/fixed-assets/route.ts', 'utf8')
    assert.match(route, /requirePermission\('accounting\.manage'\)[\s\S]*await assertRecentSignIn\(actor\)\s*switch/)
    assert.match(readFileSync('app/api/admin/budgets/route.ts', 'utf8'), /export async function POST[\s\S]*requirePermission\('accounting\.manage'\)/)
  })
  const sql = readFileSync('prisma/migrations/20261224220000_erp_budgets_assets/migration.sql', 'utf8')
  it('the migration is additive, guards assets, and adds the four accounts', () => {
    assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN)\b/i)
    assert.doesNotMatch(sql, /^\s*(DELETE\s+FROM|UPDATE\s+")/im)
    assert.equal((sql.match(/FOREIGN KEY/g) || []).length, 0)
    assert.match(sql, /CREATE TRIGGER "FixedAsset_rules" BEFORE UPDATE OR DELETE/)
    for (const k of ['fixed_assets', 'accumulated_depreciation', 'asset_disposal', 'depreciation']) assert.match(sql, new RegExp(`'${k}'\\)`), k)
  })
})
