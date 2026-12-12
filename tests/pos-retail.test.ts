import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { primaryMethod, settleTenders } from '@/lib/pos-math'
import { maskEmail, maskTail, normalizeGiftCode, shortName } from '@/lib/pos-balances'
import { refundPart } from '@/lib/pos-returns-shared'

const read = (path: string) => readFileSync(path, 'utf8')

describe('till: gift cards and store credit as payments', () => {
  it('are taken exactly, like card: never more than owed, never change', () => {
    const s = settleTenders(5000, [{ method: 'GIFT_CARD', amount: 2000 }, { method: 'STORE_CREDIT', amount: 1000 }, { method: 'CASH', amount: 3000 }])
    assert.deepEqual(s.tenders, [{ method: 'CASH', amount: 2000 }, { method: 'GIFT_CARD', amount: 2000 }, { method: 'STORE_CREDIT', amount: 1000 }])
    assert.equal(s.change, 1000)
    assert.throws(() => settleTenders(1000, [{ method: 'GIFT_CARD', amount: 2000 }]), /more than the total/)
  })
  it('count as WALLET on the order (a balance the store holds); the tenders keep the exact method', () => {
    assert.equal(primaryMethod([{ method: 'GIFT_CARD', amount: 3000 }, { method: 'CASH', amount: 1000 }]), 'WALLET')
    assert.equal(primaryMethod([{ method: 'STORE_CREDIT', amount: 500 }, { method: 'CARD', amount: 1000 }]), 'CARD')
  })
  it('refunds to store credit or a gift card take nothing out of the drawer', () => {
    assert.deepEqual(refundPart('STORE_CREDIT', 700, { rate: null, lbpStep: 1000 }), { part: { method: 'STORE_CREDIT', amount: 700 }, usdOut: 0, lbpOut: 0 })
    assert.deepEqual(refundPart('GIFT_CARD', 700, { rate: null, lbpStep: 1000 }), { part: { method: 'GIFT_CARD', amount: 700 }, usdOut: 0, lbpOut: 0 })
  })
})

describe('till: what a cashier sees of a customer', () => {
  it('a short name and masked contact only', () => {
    assert.equal(shortName('Layla Haddad'), 'Layla H.')
    assert.equal(shortName('Layla Maria Haddad'), 'Layla H.')
    assert.equal(shortName(''), 'Customer')
    assert.equal(maskEmail('layla.h@example.com'), 'l•••@example.com')
    assert.equal(maskTail('+961 70 123 456'), '•• ••• 456')
  })
  it('gift card codes are read however they were typed', () => {
    assert.equal(normalizeGiftCode('a1b2c 3d4e5-f6a7b8c9d0'), 'A1B2C-3D4E5-F6A7B-8C9D0')
    assert.equal(normalizeGiftCode('A1B2C-3D4E5-F6A7B-8C9D0'), 'A1B2C-3D4E5-F6A7B-8C9D0')
  })
})

describe('till: where the checks are made', () => {
  it('balances are spent inside the sale\'s one transaction, guarded', () => {
    const pos = read('lib/pos.ts'), b = read('lib/pos-balances.ts')
    assert.match(pos, /const shift = await lockOpenShift\(tx[\s\S]*?const gift = giftPaid \? await spendGiftCard\(tx,[\s\S]*?if \(creditPaid\) await spendStoreCredit\(tx,[\s\S]*?await tx\.order\.create/)
    assert.match(b, /tx\.giftCard\.updateMany\(\{ where: \{ id: card\.id, status: 'ACTIVE', balance: \{ gte: p\.amount \} \}/)
    assert.match(b, /await lockCustomer\(tx, p\.userId\)\s+const balance = await storeCredit\(tx/)
  })
  it('customer and gift card lookups need the till permission, are limited per cashier and refused when unsure', () => {
    for (const path of ['app/api/pos/customers/route.ts', 'app/api/pos/gift-cards/route.ts']) {
      const r = read(path)
      assert.match(r, /requirePermission\('pos\.sell'\)/)
      assert.match(r, /consumeDurableRateLimit\([^)]*\{ failClosed: true \}\)/)
    }
    assert.match(read('lib/pos-balances.ts'), /role: 'CUSTOMER', isActive: true/)
  })
  it('held sales keep lines and discount only, per cashier, for a working day', () => {
    const till = read('components/pos-till.tsx')
    assert.match(till, /const heldKey = \(cashierId: string\) => `pos\.held\.v1:\$\{cashierId\}`/)
    assert.match(till, /type Held = \{ id: string; label: string; lines: Line\[\]; discount: \{[^}]*\}; savedAt: number \}/)
    assert.match(till, /Date\.now\(\) - h\.savedAt < CART_MAX_AGE_MS/)
  })
})
