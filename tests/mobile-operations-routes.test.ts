import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Read-only additions for the Android app's Operations screens.
describe('operations endpoints for the app', () => {
  it('product names: read only, staff with products, stock, purchase orders or transfers, at most 300 ids', () => {
    const route = readFileSync('app/api/mobile/v1/product-names/route.ts', 'utf8')
    assert.match(route, /\['products\.view', 'inventory\.view', 'purchaseOrders\.view', 'transfers\.view'\]\.some/)
    assert.match(route, /\.slice\(0, 300\)/)
    assert.match(route, /select: \{ id: true, name: true, sku: true \}/)
    assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/)
  })
  it('suppliers: a GET (inventory.view) next to the existing PUT (inventory.manage)', () => {
    const route = readFileSync('app/api/admin/suppliers/route.ts', 'utf8')
    assert.match(route, /export async function GET\(\) \{\n  try \{\n    await requirePermission\('inventory\.view'\)/)
    assert.match(route, /export async function PUT[\s\S]*requirePermission\('inventory\.manage'\)/)
  })
})
