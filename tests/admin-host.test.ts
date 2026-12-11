import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { adminLink, configuredAdminHost, hiddenOnStoreHost, isAdminHost, servedOnAdminHost, storeHostOf } from '@/lib/admin-host'

const read = (path: string) => readFileSync(path, 'utf8')
const before = process.env.ADMIN_HOST
afterEach(() => { if (before === undefined) delete process.env.ADMIN_HOST; else process.env.ADMIN_HOST = before })

describe('the admin address (lib/admin-host.ts)', () => {
  it('recognises admin.<domain> before ADMIN_HOST is set, and only the configured one after', () => {
    delete process.env.ADMIN_HOST
    assert.equal(isAdminHost('admin.yallahaul.com'), true)
    assert.equal(isAdminHost('admin.yallahaul.com:443'), true)
    assert.equal(isAdminHost('yallahaul.com'), false)
    assert.equal(isAdminHost('www.yallahaul.com'), false)
    assert.equal(isAdminHost('administrator.example'), false)
    assert.equal(isAdminHost(null), false)
    process.env.ADMIN_HOST = ' Admin.YallaHaul.com '
    assert.equal(configuredAdminHost(), 'admin.yallahaul.com')
    assert.equal(isAdminHost('admin.yallahaul.com'), true)
    assert.equal(isAdminHost('admin.other.com'), false)
  })

  it('knows the store address that goes with it', () => {
    assert.equal(storeHostOf('admin.yallahaul.com'), 'yallahaul.com')
    assert.equal(storeHostOf('admin.yallahaul.com:8787'), 'yallahaul.com')
  })

  it('serves the admin, the API and files on the admin address; store pages go to the store', () => {
    for (const path of ['/admin', '/admin/orders/1', '/admin-login', '/api/admin/orders', '/api/live-chat/socket', '/_next/static/x.js', '/theme-editor-preview', '/favicon.ico']) assert.equal(servedOnAdminHost(path), true, path)
    for (const path of ['/', '/shop', '/product/x', '/ar/shop', '/checkout', '/administer']) assert.equal(servedOnAdminHost(path), false, path)
  })

  it('hides the admin pages on the store address but keeps the admin API for the Android app', () => {
    for (const path of ['/admin', '/admin/login', '/admin/orders', '/admin-login', '/theme-editor-preview']) assert.equal(hiddenOnStoreHost(path), true, path)
    for (const path of ['/api/admin/orders', '/api/mobile/v1/auth/login', '/shop', '/administer']) assert.equal(hiddenOnStoreHost(path), false, path)
  })

  it('links alerts and emails to the admin address only once ADMIN_HOST is set', () => {
    delete process.env.ADMIN_HOST
    assert.equal(adminLink('/admin/orders/1'), '/admin/orders/1')
    assert.equal(adminLink('/admin', 'https://yallahaul.com'), 'https://yallahaul.com/admin')
    process.env.ADMIN_HOST = 'admin.yallahaul.com'
    assert.equal(adminLink('/admin/orders/1'), 'https://admin.yallahaul.com/admin/orders/1')
    assert.equal(adminLink('/admin', 'https://yallahaul.com'), 'https://admin.yallahaul.com/admin')
  })
})

describe('wiring', () => {
  it('proxy: admin address rules, store address hides the admin once configured, signed second-pass marker', () => {
    const proxy = read('proxy.ts')
    assert.match(proxy, /if \(requestPath === '\/robots\.txt'\) return .*Disallow: \//)
    assert.match(proxy, /if \(!servedOnAdminHost\(requestPath\)\) return NextResponse\.redirect\(toStore\(\), 307\)/)
    assert.match(proxy, /else if \(\(configuredAdminHost\(\) && !onAdminHost && hiddenOnStoreHost\(requestPath\)\)/)
    assert.match(proxy, /await validAdminMark\(request\.headers\.get\('x-nonce'\), request\.headers\.get\(ADMIN_MARK_HEADER\)\)/)
    assert.match(proxy, /headers\.delete\(ADMIN_PASS_HEADER\); headers\.delete\(ADMIN_MARK_HEADER\)/)
    assert.match(proxy, /response\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\)/)
  })
  it('maintenance lets staff through with the staff_view copy, checked as a staff session', () => {
    assert.match(read('proxy.ts'), /!\(await isStaffSession\(request\.cookies\.get\(STAFF_VIEW_COOKIE\)\?\.value\)\)/)
  })
  it('sign-in on the admin address copies the session to the store domain; sign-out clears it', () => {
    const auth = read('lib/auth.ts')
    assert.match(auth, /if \(domain\) store\.set\(STAFF_VIEW_COOKIE, token, \{ \.\.\.SESSION_COOKIE_OPTIONS, domain \}\)/)
    assert.match(auth, /if \(domain\) store\.set\(STAFF_VIEW_COOKIE, '', \{[^}]*maxAge: 0, domain \}\)/)
  })
  it('"View store" links ask the admin address for the store', () => {
    assert.match(read('components/admin-nav.tsx'), /href="\/\?view=store"/)
    assert.match(read('app/admin/page.tsx'), /href="\/\?view=store"/)
  })
  it('browser alerts and owner emails use the admin address', () => {
    assert.match(read('lib/push.ts'), /payload\.url\.startsWith\('\/admin'\) \? \{ \.\.\.payload, url: adminLink\(payload\.url\) \}/)
    assert.match(read('lib/email.ts'), /adminLink\('\/admin', siteUrl\(\)\)/)
  })
})
