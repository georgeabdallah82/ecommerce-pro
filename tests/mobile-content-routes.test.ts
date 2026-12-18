import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Content endpoints the staff app reads, and what they may send.
describe('content endpoints for the app', () => {
  it('questions: a read-only GET for reviews.view; answering and deleting still need reviews.manage', () => {
    const route = readFileSync('app/api/admin/questions/route.ts', 'utf8')
    assert.match(route, /export async function GET\(\) \{\n  try \{\n    await requirePermission\('reviews\.view'\)/)
    assert.match(route, /product: \{ select: \{ id: true, name: true, slug: true \} \}/)
    for (const m of ['PATCH', 'DELETE']) assert.match(route, new RegExp(`export async function ${m}[\\s\\S]*?requirePermission\\('reviews\\.manage'\\)`))
  })
  it('reviews: only the product name, address and id go out with a review (never its cost or stock)', () => {
    for (const path of ['app/api/admin/reviews/route.ts', 'app/admin/reviews/page.tsx']) {
      const source = readFileSync(path, 'utf8').replace(/\s+/g, '')
      assert.doesNotMatch(source, /product:true/, path)
      assert.match(source, /product:\{select:\{id:true,name:true,slug:true\}\}/, path)
    }
  })
})
