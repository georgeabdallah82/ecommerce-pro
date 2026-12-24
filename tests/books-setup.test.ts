import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { openingPosting, readOpening } from '@/lib/books-setup'
import { isBalanced } from '@/lib/accounting'

// Set up the books (docs/books-setup-2026-12.md).
describe('the opening entry', () => {
  it('bank, cash and stock against the owner\'s equity, on the start day, balanced', () => {
    const p = openingPosting({ date: '2026-01-01', bank: 500000, cash: 20000, stock: 300000 })
    assert.deepEqual([p.documentKey, p.date], ['opening:2026-01-01', '2026-01-01'])
    assert.deepEqual(p.lines, [{ account: 'bank', debit: 500000 }, { account: 'cash', debit: 20000 }, { account: 'stock', debit: 300000 }, { account: 'equity', credit: 820000 }])
    assert.ok(isBalanced(p.lines))
  })
  it('an overdrawn bank is money owed: a credit, and the equity follows', () => {
    const p = openingPosting({ date: '2026-01-01', bank: -100000, cash: 0, stock: 40000 })
    assert.deepEqual(p.lines, [{ account: 'bank', credit: 100000 }, { account: 'stock', debit: 40000 }, { account: 'equity', debit: 60000 }])
    assert.ok(isBalanced(p.lines))
    assert.deepEqual(openingPosting({ date: '2026-01-01', bank: 0, cash: 0, stock: 0 }).lines, [])
  })
  it('a saved opening is read back, and anything else is no opening', () => {
    assert.equal(readOpening('{"date":"2026-01-01","bank":1,"cash":2,"stock":3,"savedAt":"x"}')?.stock, 3)
    assert.equal(readOpening('{"date":"soon"}'), null)
    assert.equal(readOpening('not json'), null)
  })
  it('saving posts to the books, so it needs accounting.manage and a recent sign-in', () => {
    const route = readFileSync('app/api/admin/books/setup/route.ts', 'utf8')
    assert.match(route, /export async function POST[\s\S]*requirePermission\('accounting\.manage'\)[\s\S]*await assertRecentSignIn\(actor\)/)
  })
})
