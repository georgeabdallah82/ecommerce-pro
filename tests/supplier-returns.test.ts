import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { returnVat } from '@/lib/supplier-returns-shared'
import { supplierReturnPosting, net, isBalanced } from '@/lib/accounting'

describe('returns to suppliers', () => {
  it('the VAT share follows the goods and never goes past what is left of the bill\'s VAT', () => {
    // Bill: 10 x 5.00 + 11% = 55.50.
    assert.equal(returnVat({ billTotal: 5550, billVat: 550, vatReturned: 0, goods: 2000 }), 220)
    assert.equal(returnVat({ billTotal: 5550, billVat: 550, vatReturned: 440, goods: 2000 }), 110)
    assert.equal(returnVat({ billTotal: 5550, billVat: 550, vatReturned: 550, goods: 1000 }), 0)
    assert.equal(returnVat({ billTotal: 1000, billVat: 0, vatReturned: 0, goods: 500 }), 0)
    assert.equal(returnVat({ billTotal: 5550, billVat: 550, vatReturned: 0, goods: 0 }), 0)
  })

  it('every posting balances: credit, money back, stock or supplier costs, VAT', () => {
    const base = { id: 'r', number: 'RET-00001', supplierName: 'Acme', issuedOn: '2026-12-26' }
    for (const r of [
      { ...base, total: 2220, vatAmount: 220, refundAmount: 0, refundMethod: null, billSource: 'PURCHASE_ORDER' },
      { ...base, total: 2220, vatAmount: 220, refundAmount: 2220, refundMethod: 'BANK_TRANSFER', billSource: 'PURCHASE_ORDER' },
      { ...base, total: 300, vatAmount: 0, refundAmount: 100, refundMethod: 'CASH', billSource: 'MANUAL' },
    ]) {
      const p = supplierReturnPosting(r)
      assert.ok(isBalanced(p.lines), JSON.stringify(r))
      assert.equal(p.documentKey, 'sret:r')
    }
    assert.deepEqual(Object.fromEntries(net(supplierReturnPosting({ ...base, total: 2220, vatAmount: 220, refundAmount: 2220, refundMethod: 'BANK_TRANSFER', billSource: 'PURCHASE_ORDER' }).lines)), { bank: 2220, stock: -2000, vat_input: -220 })
  })
})
