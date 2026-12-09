import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { translate } from '@/lib/i18n'

// Account round (docs/account-round-2026-12.md).
const read = (p: string) => readFileSync(p, 'utf8')

describe('account hub', () => {
  const page = read('app/account/page.tsx')
  it('greets by first name and lists only the latest three orders, with readable dates', () => {
    assert.ok(page.includes("t('Hi, {name}',{name:firstName})"))
    assert.ok(page.includes('take:3,include:{items:true}'))
    assert.ok(page.includes("o.createdAt.toLocaleDateString(locale,{dateStyle:'medium'})"))
  })
  it('folds password, data and delete into account settings, with sign out last', () => {
    assert.equal((page.match(/<details className="card accountFold/g) || []).length, 3)
    assert.ok(page.indexOf('accountSignOut') > page.indexOf('<DeleteAccount/>'))
    assert.equal(translate('ar', 'Account settings'), 'إعدادات الحساب')
  })
  it('the folded forms lose their own card and heading', () => {
    const css = read('app/storefront-brand.css')
    assert.ok(css.includes('html body.mk .accountFold > :is(form, section).card > h2:first-child { display: none; }'))
  })
})

describe('empty states and dates', () => {
  it('the orders list shows readable dates', () => {
    assert.ok(read('app/account/orders/page.tsx').includes("o.createdAt.toLocaleDateString(locale, { dateStyle: 'medium' })"))
  })
  it('no search results offers the categories that have products, without "0 products"', () => {
    const shop = read('components/aliexpress-shop.tsx')
    assert.ok(shop.includes('<nav className="shopEmptyCats"'))
    assert.ok(shop.includes('const shownCollections = collections.filter(c => c.count === undefined || Number(c.count) > 0)'))
    assert.ok(shop.includes("{total > 0 && <p className=\"aliResultCount\">"))
    assert.ok(read('app/shop/page.tsx').includes("_count:{select:{products:{where:{product:{status:ProductStatus.ACTIVE}}}}}"))
  })
  it('the empty cart icon is cream with a red bag', () => {
    assert.ok(read('app/storefront-brand.css').includes('html body.mk .cartPage .emptyCartUX .icon { background: #fff1e6 !important; color: #d7261e !important; }'))
  })
})
