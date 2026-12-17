import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'

// Product edits answer errors with the right status and never with an internal message (docs/remediation-2026-12.md).
describe('product PATCH errors', () => {
  it('goes through routeError after the duplicate check, not "message, 400"', () => {
    const route = readFileSync('app/api/admin/products/[id]/route.ts', 'utf8')
    const patch = route.slice(route.indexOf('export async function PATCH'), route.indexOf('export async function DELETE'))
    assert.match(patch, /return routeError\(e,'Unable to update product',400\)/)
    assert.doesNotMatch(patch, /return json\(\{error:message\},\{status:400\}\)/)
  })

  it('routeError: 401, 403, the person\'s message with its status, and a hidden 500 for anything else', async () => {
    const quiet = console.error; console.error = () => {}
    try {
      const signedOut = routeError(new Error('UNAUTHORIZED'), 'Unable to update product', 400)
      assert.equal(signedOut.status, 401)
      const forbidden = routeError(new Error('FORBIDDEN'), 'Unable to update product', 400)
      assert.equal(forbidden.status, 403)
      const user = routeError(userError('Every variant needs a SKU', 422), 'Unable to update product', 400)
      assert.equal(user.status, 422); assert.equal((await user.json()).error, 'Every variant needs a SKU')
      const internal = routeError(new Error('Invalid `prisma.product.update()` invocation: column "x" does not exist at /app/lib/x.ts:12'), 'Unable to update product', 400)
      assert.equal(internal.status, 500)
      const body = await internal.json()
      assert.doesNotMatch(JSON.stringify(body), /prisma|column|\.ts|invocation/)
      const typeError = routeError(new TypeError("Cannot read properties of undefined (reading 'id')"), 'Unable to update product', 400)
      assert.equal(typeError.status, 500); assert.doesNotMatch(JSON.stringify(await typeError.json()), /Cannot read/)
    } finally { console.error = quiet }
  })
})
