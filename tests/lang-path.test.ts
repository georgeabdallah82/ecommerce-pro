import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { arabicInnerPath, hasLangAlternates, langAlternates, localePath, storePath } from '@/lib/lang-path'
import { resolveLang } from '@/lib/i18n'

const read = (path: string) => readFileSync(path, 'utf8')

describe('Arabic addresses (lib/lang-path.ts)', () => {
  it('maps /ar addresses to the store page they show', () => {
    assert.equal(arabicInnerPath('/ar'), '/')
    assert.equal(arabicInnerPath('/ar/'), '/')
    assert.equal(arabicInnerPath('/ar/shop'), '/shop')
    assert.equal(arabicInnerPath('/ar/product/oud-oil'), '/product/oud-oil')
    assert.equal(arabicInnerPath('/shop'), null)
    assert.equal(arabicInnerPath('/arabic-coffee'), null)
  })

  it('gives the admin, the API, Next files and plain files no Arabic address', () => {
    for (const path of ['/ar/admin', '/ar/admin/orders', '/ar/api/cart', '/ar/_next/static/x.js', '/ar/ar/shop', '/ar/sitemap.xml', '/ar/theme-editor-preview', '/ar/maintenance']) {
      assert.equal(arabicInnerPath(path), null, path)
    }
  })

  it('builds the address of a page in each language', () => {
    assert.equal(localePath('/', 'ar'), '/ar')
    assert.equal(localePath('/shop', 'ar'), '/ar/shop')
    assert.equal(localePath('/ar/shop', 'ar'), '/ar/shop')
    assert.equal(localePath('/ar/shop', 'en'), '/shop')
    assert.equal(localePath('/ar', 'en'), '/')
    assert.equal(storePath('/ar/collections/new'), '/collections/new')
  })

  it('names each language version as canonical, with the English/Arabic pair, only while Arabic is on', () => {
    assert.deepEqual(langAlternates('/shop', 'en', false), { canonical: '/shop' })
    assert.deepEqual(langAlternates('/shop', 'en', true), { canonical: '/shop', languages: { en: '/shop', ar: '/ar/shop', 'x-default': '/shop' } })
    assert.deepEqual(langAlternates('/shop', 'ar', true), { canonical: '/ar/shop', languages: { en: '/shop', ar: '/ar/shop', 'x-default': '/shop' } })
    assert.deepEqual(langAlternates('/', 'ar', true).canonical, '/ar')
  })

  it('keeps private and one-off pages out of the language pairs', () => {
    for (const path of ['/cart', '/checkout', '/account', '/account/orders', '/order/success', '/track/abc', '/wishlist']) assert.equal(hasLangAlternates(path), false, path)
    for (const path of ['/', '/shop', '/product/x', '/collections/y', '/blog/z', '/privacy-policy', '/about-us']) assert.equal(hasLangAlternates(path), true, path)
  })
})

describe('resolveLang with an Arabic address', () => {
  const on = { arabic: true, defaultLang: 'en' as const }
  it('is Arabic whatever the cookie says, once Arabic is on', () => {
    assert.equal(resolveLang({ path: '/shop', cookie: 'en', settings: on, urlLang: 'ar' }), 'ar')
    assert.equal(resolveLang({ path: '/shop', cookie: 'en', settings: on }), 'en')
  })
  it('stays English while Arabic is off (the layout then sends the visitor to the English address)', () => {
    assert.equal(resolveLang({ path: '/shop', settings: { arabic: false }, urlLang: 'ar' }), 'en')
    assert.equal(resolveLang({ path: '/shop', preview: true, settings: { arabic: false }, urlLang: 'ar' }), 'ar')
  })
})

describe('wiring', () => {
  it('proxy serves /ar addresses from the same pages and remembers Arabic in the cookie', () => {
    const proxy = read('proxy.ts')
    assert.match(proxy, /const arabicPath = arabicInnerPath\(requestPath\)/)
    assert.match(proxy, /if \(arabicPath \|\| headers\.get\(LANG_PATH_HEADER\) === 'ar'\) headers\.set\(LANG_PATH_HEADER, 'ar'\)\n    else headers\.delete\(LANG_PATH_HEADER\)/)
    assert.match(proxy, /arabicPath \? NextResponse\.rewrite\(pageUrl\(\), forward\)/)
    assert.match(proxy, /response\.cookies\.set\(LANG_COOKIE, 'ar'/)
  })
  it('layout sends an Arabic address to English while Arabic is off, and adds hreflang links', () => {
    const layout = read('app/layout.tsx')
    assert.match(layout, /LANG_PATH_HEADER\) === 'ar' && lang !== 'ar'\) redirect\(/)
    assert.match(layout, /alternates,\n/)
  })
  it('sitemap lists the Arabic addresses with their alternates', () => {
    const sitemap = read('app/sitemap.ts')
    assert.match(sitemap, /localePath\(e\.path, 'ar'\)/)
    assert.match(sitemap, /alternates = \{ languages: \{ en, ar, 'x-default': en \} \}/)
  })
  it('storefront components read the page path without /ar', () => {
    for (const file of ['components/store-nav-fixed.tsx', 'components/market-chrome.tsx', 'components/cookie-consent.tsx', 'components/skip-link.tsx']) {
      const source = read(file)
      assert.doesNotMatch(source, /usePathname\(\)/, file)
      assert.match(source, /useStorePathname\(\)/, file)
    }
  })
})
