import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { authErrorReply } from '@/lib/api-error'

const read = (path: string) => readFileSync(path, 'utf8')

test('authErrorReply answers 401 for a signed-out request and 403 for a missing permission', async () => {
  const signedOut = authErrorReply(new Error('UNAUTHORIZED'), { 'Cache-Control': 'no-store' })!
  assert.equal(signedOut.status, 401)
  assert.equal(signedOut.headers.get('cache-control'), 'no-store')
  assert.equal((await signedOut.json()).error, 'Please sign in to continue.')
  assert.equal(authErrorReply(new Error('FORBIDDEN'))!.status, 403)
  assert.equal(authErrorReply(new Error('database down')), null)
  assert.equal(authErrorReply('UNAUTHORIZED'), null)
})

// These routes have their own catch blocks ending in a 500: a signed-out request used to land there.
const CUSTOMER_ROUTES = [
  'app/api/admin/customers/route.ts',
  'app/api/admin/customers/[id]/credit/route.ts',
  'app/api/admin/customers/[id]/coins/route.ts',
  'app/api/admin/customers/[id]/tags/route.ts',
  'app/api/admin/customers/[id]/segments/route.ts',
]

test('admin customer routes answer sign-in and permission errors before their 500 fallback', () => {
  for (const file of CUSTOMER_ROUTES) {
    const source = read(file)
    for (const block of source.split(/catch \(\w+\) \{/).slice(1)) {
      const fallback = block.indexOf('status: 500')
      if (fallback === -1) continue
      const guard = block.indexOf('authErrorReply(')
      assert.ok(guard !== -1 && guard < fallback, `${file}: a catch block reaches its 500 without authErrorReply`)
    }
  }
})

test('admin login refuses a body that is not a form with 400, not 500', async () => {
  const { POST } = await import('@/app/api/admin/login/route')
  const res = await POST(new Request('https://example.test/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))
  assert.equal(res.status, 400)
})

test('runtime-stats compares CRON_SECRET in constant time', () => {
  const source = read('app/api/internal/runtime-stats/route.ts')
  assert.match(source, /timingSafeEqual/)
  assert.doesNotMatch(source, /!== `Bearer/)
})
