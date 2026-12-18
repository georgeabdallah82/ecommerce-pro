import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Read-only endpoints for the Android app's last admin screens, and the shared reads behind the web pages.
const read = (path: string) => readFileSync(path, 'utf8')
const readOnly = (source: string) => assert.doesNotMatch(source, /export async function (POST|PUT|PATCH|DELETE)/)

describe('delivery, drivers and follow-up endpoints for the app', () => {
  it('the delivery sheet and drivers pages read through lib/delivery-overview.ts, like the app endpoints', () => {
    assert.match(read('app/admin/orders/deliveries/page.tsx'), /deliverySheetData\(\)/)
    assert.match(read('app/admin/orders/drivers/page.tsx'), /driverRows\(\)/)
    assert.match(read('app/api/mobile/v1/deliveries/route.ts'), /deliverySheetData\(\)/)
    assert.match(read('app/api/mobile/v1/drivers/route.ts'), /driverRows\(\)/)
  })
  it("the app sheet does not carry the drivers' private links; the drivers list (orders.view, like the web page) does", () => {
    const route = read('app/api/mobile/v1/deliveries/route.ts')
    assert.match(route, /drivers: sheet\.drivers\.map\(d => \(\{ id: d\.id, name: d\.name, phone: d\.phone \}\)\)/)
  })
  for (const [path, permission] of [
    ['app/api/mobile/v1/deliveries/route.ts', 'orders.view'],
    ['app/api/mobile/v1/drivers/route.ts', 'orders.view'],
    ['app/api/mobile/v1/unfinished-checkouts/route.ts', 'abandonedCheckouts.view'],
    ['app/api/mobile/v1/wholesale/route.ts', 'customers.view'],
    ['app/api/mobile/v1/searches/route.ts', 'reports.view'],
  ] as const) {
    it(`${path}: read only, ${permission}`, () => {
      const source = read(path)
      readOnly(source)
      assert.ok(source.includes(`requirePermission('${permission}')`), path)
      assert.match(source, /export async function GET\(/)
      assert.match(source, /'Cache-Control': 'private, no-store'/)
    })
  }
  it('the unfinished-checkouts reminder is written by the same helper as the web page', () => {
    assert.match(read('app/api/mobile/v1/unfinished-checkouts/route.ts'), /whatsappChatLink\(r\.phone, unfinishedCheckoutMessage\(/)
    assert.match(read('components/unfinished-checkouts.tsx'), /unfinishedCheckoutMessage\(/)
  })
})
