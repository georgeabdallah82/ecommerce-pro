import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Read-only GETs added for the Android app's Marketing screens; the existing writes keep their stricter permissions.
const getThen = (perm: string) => new RegExp(`export async function GET\\(\\) \\{\\n  try \\{\\n    await requirePermission\\('${perm.replace('.', '\\.')}'\\)`)

describe('marketing endpoints for the app', () => {
  it('influencers: GET needs coupons.view; add, edit and remove need coupons.manage', () => {
    const route = readFileSync('app/api/admin/influencers/route.ts', 'utf8')
    assert.match(route, getThen('coupons.view'))
    for (const m of ['POST', 'PATCH', 'DELETE']) assert.match(route, new RegExp(`export async function ${m}[\\s\\S]*?requirePermission\\('coupons\\.manage'\\)`))
  })
  it('occasions: GET needs coupons.view; saving needs coupons.manage', () => {
    const route = readFileSync('app/api/admin/marketing/occasions/route.ts', 'utf8')
    assert.match(route, getThen('coupons.view'))
    assert.match(route, /export async function PUT[\s\S]*?requirePermission\('coupons\.manage'\)/)
  })
  it('rewards: GET needs customers.view; saving and sending need coupons.manage', () => {
    const route = readFileSync('app/api/admin/rewards/route.ts', 'utf8')
    assert.match(route, getThen('customers.view'))
    for (const m of ['PUT', 'POST']) assert.match(route, new RegExp(`export async function ${m}[\\s\\S]*?requirePermission\\('coupons\\.manage'\\)`))
  })
})
