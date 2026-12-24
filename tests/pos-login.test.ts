import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { skipsMaintenanceCheck } from '@/lib/maintenance-paths'
import { POS_LOGIN_PATH, servedOnPosHost } from '@/lib/pos-host'

// The POS's own sign-in (app/pos/login), apart from the admin's.
const read = (p: string) => readFileSync(p, 'utf8')

describe('the POS sign-in is its own', () => {
  it('lives at /pos/login on the POS address; the admin sign-in is not served there', () => {
    assert.equal(POS_LOGIN_PATH, '/pos/login')
    assert.equal(servedOnPosHost('/pos/login'), true)
    assert.equal(servedOnPosHost('/admin/login'), false)
  })
  it('opens while the store is in maintenance (the till is staff-only), and nothing like /posters does', () => {
    for (const p of ['/pos', '/pos/login']) assert.equal(skipsMaintenanceCheck(p), true, p)
    for (const p of ['/posters', '/position']) assert.equal(skipsMaintenanceCheck(p), false, p)
  })
  it('the till and its page send a signed-out person to the POS sign-in, never the admin\'s', () => {
    assert.match(read('app/pos/page.tsx'), /redirect\('\/pos\/login'\)/)
    const till = read('components/pos-till.tsx')
    assert.doesNotMatch(till, /\/admin\/login/)
    assert.equal((till.match(/location\.assign\('\/pos\/login'\)/g) || []).length, 5)
  })
  it('signs in "for the POS" through the same hardened API, and ends at the till', () => {
    const form = read('components/pos-login-form.tsx')
    assert.match(form, /form\.set\('for', 'pos'\)/)
    assert.match(form, /fetch\('\/api\/admin\/login', \{ method: 'POST', body: form \}\)/)
    assert.match(form, /window\.location\.assign\('\/pos'\)/)
    assert.doesNotMatch(form, /assign\('\/admin/)
  })
  it('refuses staff without POS access at the password, before any 2-step code or session', () => {
    const api = read('app/api/admin/login/route.ts')
    const check = api.indexOf("if (form.get('for') === 'pos')")
    assert.ok(check > 0)
    assert.ok(check < api.indexOf('await setTwoStepTicket(user.id)') && check < api.indexOf('await setEnrollTicket(user.id)'), 'checked before the 2-step ticket is given')
    assert.ok(check > api.indexOf('verifyPassword(password, user.passwordHash)'), 'only after the password is right')
    assert.match(api, /hasPermission\(\{ role: user\.role as any, permissions \}, 'pos\.sell'\)/)
    assert.match(api, /code: 'NO_POS_ACCESS' \}, \{ status: 403/)
  })
  it('a signed-in cashier who opens the sign-in goes straight to the till', () => {
    assert.match(read('app/pos/login/page.tsx'), /hasPermission\(user, 'pos\.sell'\)\) redirect\('\/pos'\)/)
  })
})
