import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

describe('collections and bundles for the app', () => {
  it('a collection lists only what the editor shows of each product: never cost, stock or options', () => {
    const route = read('app/api/admin/collections/[id]/route.ts')
    assert.match(route, /product: \{ select: \{ id: true, name: true, slug: true, sku: true, status: true, basePrice: true, images: \{ select: \{ url: true \}/)
    assert.doesNotMatch(route, /inventory: true|costPrice|variants:/)
  })
  it('bundles: a read-only app endpoint (products.view); saving stays PUT /api/admin/bundles (products.manage)', () => {
    const route = read('app/api/mobile/v1/bundles/route.ts')
    assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/)
    assert.match(route, /requirePermission\('products\.view'\)/)
    assert.match(read('app/api/admin/bundles/route.ts'), /export async function PUT[\s\S]*requirePermission\('products\.manage'\)/)
  })
  it('the overview uses the store\u2019s own rule: a bundle shows only when cheaper than its items bought separately', () => {
    const lib = read('lib/bundles.ts')
    assert.match(lib, /b\.price >= fullPrice \? 'Not cheaper than buying the items separately'/)
    assert.match(lib, /if \(items\.length !== b\.items\.length \|\| b\.price <= 0 \|\| b\.price >= fullPrice\) continue/)
    assert.doesNotMatch(lib.slice(lib.indexOf('export async function bundlesOverview'), lib.indexOf('export async function publicBundles')), /costPrice/)
  })
})
