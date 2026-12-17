import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Every way staff can send money back needs the refund permission AND a recent confirmation of the password or a
// 2-step code (lib/reauth.ts), and every screen that can trigger one asks for that confirmation
// (docs/remediation-2026-12.md).
const read = (path: string) => readFileSync(path, 'utf8')

describe('refund paths on the server', () => {
  it('the refund route itself', () => {
    const s = read('app/api/admin/refunds/route.ts')
    assert.match(s, /await requirePermission\('orders\.refund'\)\s*\/\/[^\n]*\n\s*await assertRecentSignIn\(actor\)/)
  })

  it('a return with a refund, created or received', () => {
    for (const path of ['app/api/admin/returns/route.ts', 'app/api/admin/returns/[id]/route.ts']) {
      const s = read(path)
      assert.match(s, /if \(requestedRefund > 0 && !hasPermission\(actor, 'orders\.refund'\)\) throw new Error\('FORBIDDEN'\)\n[^\n]*\n\s*if \(requestedRefund > 0\) await assertRecentSignIn\(actor\)/, path)
      // The confirmation request reaches the screen with its code, not as a 500.
      assert.match(s, /if \(error instanceof UserError && \(error\.code \|\| error\.status\)\) return \{ message: error\.message, status: error\.status \?\? 400, code: error\.code \}/, path)
      assert.match(s, /json\(\{ error: failure\.message, \.\.\.\(failure\.code \? \{ code: failure\.code \} : \{\}\) \}, \{ status: failure\.status \}\)/, path)
    }
  })

  it('cancelling a paid order', () => {
    assert.match(read('app/api/admin/orders/route.ts'), /if \(!hasPermission\(actor, 'orders\.refund'\)\) throw new Error\('FORBIDDEN'\)\n[^\n]*\n\s*await assertRecentSignIn\(actor\)/)
  })

  it('lowering a paid order with an order edit (it refunds the difference): refund permission too, not only orderEdits.manage', () => {
    const s = read('app/api/admin/order-edits/[id]/route.ts')
    const branch = s.slice(s.indexOf("if (paymentAdjustment?.type === 'refund') {"), s.indexOf('const refundable = remainingRefundable(refundableOrder)'))
    assert.match(branch, /if \(!hasPermission\(actor, 'orders\.refund'\)\) throw userError\([^)]*403\)/)
    assert.match(branch, /await assertRecentSignIn\(actor\)/)
  })

  it('the Android app (bearer token, no cookie) is told to use the admin website, not to "confirm" with nothing to press', () => {
    const auth = read('lib/auth.ts')
    assert.match(auth, /const fromApp = !\(await cookies\(\)\)\.get\('session'\)\?\.value && !!bearerToken\(\(await headers\(\)\)\.get\('authorization'\)\)/)
    assert.match(auth, /APP_REAUTH_MESSAGE = '[^']*confirm it is you[^']*Update the app[^']*admin website[^']*'/)
    // The app shows the server's message (android-admin ApiResult.kt httpError).
    assert.match(read('android-admin/app/src/main/java/com/yallahaul/admin/core/network/ApiResult.kt'), /val serverMessage = parsed\?\.error/)
  })

  it('the app confirms with its password or 2-step code and sends the confirmation back in X-Reauth', () => {
    const reauth = read('lib/reauth.ts')
    // The header is only read when there is no browser session, so the web works exactly as before.
    assert.match(reauth, /jar\.get\(REAUTH_COOKIE\)\?\.value \|\| \(!jar\.get\('session'\)\?\.value \? \(await headers\(\)\)\.get\(REAUTH_HEADER\)/)
    assert.match(reauth, /export const REAUTH_HEADER = 'x-reauth'/)
    const route = read('app/api/admin/reauth/route.ts')
    assert.match(route, /if \(fromApp\) return NextResponse\.json\(\{ ok: true, seconds: REAUTH_SECONDS, token: await reauthToken\(user\.id\) \}/)
    // Same checks and limits as the web: rate limit before the password, audit after.
    assert.ok(route.indexOf('consumeDurableRateLimit(limitKey') < route.indexOf('verifyPassword('))
    assert.ok(route.indexOf("audit(user.id, 'user.confirmed_sensitive_action'") < route.indexOf('if (fromApp) return'))
    const app = 'android-admin/app/src/main/java/com/yallahaul/admin/'
    assert.match(read(app + 'core/network/ApiService.kt'), /@POST\("api\/admin\/reauth"\) suspend fun confirmIdentity/)
    assert.match(read(app + 'ui/orders/OrderDetailViewModel.kt'), /"REAUTH_REQUIRED" -> \{ pending = call to success; _confirm\.value = PendingConfirm\(\) \}/)
  })

  it('a confirmation token is tied to its account and expires', async () => {
    const { isFreshReauth } = await import('@/lib/reauth')
    assert.equal(isFreshReauth({ type: 'reauth', sub: 'u1', exp: 200 }, 'u1', 100), true)
    assert.equal(isFreshReauth({ type: 'reauth', sub: 'u2', exp: 200 }, 'u1', 100), false)
    assert.equal(isFreshReauth({ type: 'reauth', sub: 'u1', exp: 99 }, 'u1', 100), false)
    assert.equal(isFreshReauth({ type: 'session', sub: 'u1', exp: 200 }, 'u1', 100), false)
  })

  it('the confirmation is a 403 with REAUTH_REQUIRED that routeError passes on', () => {
    assert.match(read('lib/auth.ts'), /throw userError\(fromApp \? APP_REAUTH_MESSAGE : 'Confirm it is you to continue\.', 403, 'REAUTH_REQUIRED'\)/)
    assert.match(read('lib/api-error.ts'), /if \(e instanceof UserError\) return json\(\{ error: e\.message, \.\.\.\(e\.code \? \{ code: e\.code \} : \{\}\) \}/)
  })
})

describe('screens that can trigger a refund ask for the confirmation', () => {
  const cases: Array<[string, RegExp[]]> = [
    ['components/returns-admin.tsx', [/runReauthed\(askForConfirmation, \(\) => api\('\/api\/admin\/returns', \{/, /runReauthed\(askForConfirmation, \(\) => api\(`\/api\/admin\/returns\/\$\{encodeURIComponent\(receiving\.id\)\}`, \{/]],
    ['components/order-edit-detail.tsx', [/runReauthed\(askForConfirmation, \(\) => api\(`\/api\/admin\/order-edits\/\$\{edit\.id\}`, \{ method: 'POST' \}\)\)/]],
    ['components/order-detail-admin.tsx', [/runReauthed\(askForConfirmation, \(\) => api\('\/api\/admin\/orders', \{ method: 'PATCH', body: JSON\.stringify\(\{ id: o\.id, \.\.\.data \}\) \}\)\)/]],
    ['components/orders-admin-shopify.tsx', [/runReauthed\(askForConfirmation, \(\) => api\('\/api\/admin\/orders', \{ method: 'PATCH', body: JSON\.stringify\(\{ id: order\.id, \.\.\.data \}\) \}\)\)/, /runReauthed\(askForConfirmation, \(\) => api\('\/api\/admin\/orders', \{ method: 'PATCH', body: JSON\.stringify\(\{ id, status \}\) \}\)\)/]],
  ]
  for (const [path, patterns] of cases) {
    it(path, () => {
      const s = read(path)
      for (const p of patterns) assert.match(s, p)
      assert.match(s, /const askForConfirmation = useReauth\(\)/)
      // The request helper keeps the server's code, which runReauthed looks for.
      assert.match(s, /code: (d|data)\.code|error\.code = data\.code/)
    })
  }
})
