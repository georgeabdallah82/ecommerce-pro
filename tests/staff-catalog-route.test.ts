import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { BUILT_IN_ROLES, PERMISSION_SECTIONS } from '@/lib/permission-groups'
import { ALL_PERMISSIONS, OWNER_ONLY_PERMISSIONS } from '@/lib/permissions'

// The app's Staff & roles screens read the website's own permission list (app/api/mobile/v1/staff-catalog).
describe('staff catalogue for the app', () => {
  it('is the website list, read only, behind users.view', () => {
    const route = readFileSync('app/api/mobile/v1/staff-catalog/route.ts', 'utf8')
    assert.match(route, /await requirePermission\('users\.view'\)/)
    assert.match(route, /sections: PERMISSION_SECTIONS/)
    assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/)
  })
  it('every permission a role can hold appears in the sections the app shows', () => {
    const shown = new Set(PERMISSION_SECTIONS.flatMap(s => s.areas.flatMap(a => [a.view, a.manage, ...(a.extra || []).map(x => x.permission)].filter(Boolean))))
    // Owner-only permissions (staff management, reopening the books) are never given by a role, so never shown.
    const missing = ALL_PERMISSIONS.filter(p => !shown.has(p) && !OWNER_ONLY_PERMISSIONS.includes(p))
    assert.deepEqual(missing, [])
    assert.equal(BUILT_IN_ROLES.length, 5)
  })
})
