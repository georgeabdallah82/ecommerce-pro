import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { cleanMenu } from '@/lib/navigation-admin'
import { menuProblems } from '@/lib/menu-editor'

// The store menu as the staff app saves it (lib/navigation-admin.ts) and the problems both editors show (lib/menu-editor.ts).
describe('store menu from the app', () => {
  it('keeps the known fields, names an unnamed item "Untitled" and leaves out a picture with no image, like the web Save', () => {
    const r = cleanMenu([
      { id: 'shop', label: ' Shop ', labelAr: 'تسوق', url: '/shop', extra: 'dropped', children: [] },
      { id: 'kid', label: '', url: '/blog', parentId: 'shop', group: 'Read' },
      { id: 'pic', label: 'Tile', parentId: 'shop', imageUrl: '' },
      { id: 'lost', label: 'Orphan', parentId: 'gone' },
    ])
    assert.ok(r.ok)
    if (!r.ok) return
    assert.deepEqual(r.items.map(i => i.id), ['shop', 'kid', 'lost'])
    assert.deepEqual(r.items[0], { id: 'shop', label: 'Shop', labelAr: 'تسوق', url: '/shop', type: 'custom', parentId: null, resourceId: null, group: null, imageUrl: null })
    assert.equal(r.items[1].label, 'Untitled')
    assert.equal(r.items[2].parentId, null, 'an item whose parent is gone moves to the top row')
  })
  it('refuses loops, a fourth level, repeated ids and a missing list', () => {
    assert.deepEqual(cleanMenu([{ id: 'a', label: 'A', parentId: 'b' }, { id: 'b', label: 'B', parentId: 'a' }]), { ok: false, error: 'A menu item is placed under itself.' })
    const deep = cleanMenu([{ id: 'a', label: 'A' }, { id: 'b', label: 'B', parentId: 'a' }, { id: 'c', label: 'C', parentId: 'b' }, { id: 'd', label: 'D', parentId: 'c' }])
    assert.equal(deep.ok, false)
    assert.ok(cleanMenu([{ id: 'a', label: 'A' }, { id: 'b', label: 'B', parentId: 'a' }, { id: 'c', label: 'C', parentId: 'b' }]).ok, 'three levels are fine')
    assert.equal(cleanMenu([{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }]).ok, false)
    assert.equal(cleanMenu({ items: [] }).ok, false)
    assert.equal(cleanMenu(Array.from({ length: 301 }, (_, i) => ({ id: `x${i}`, label: 'X' }))).ok, false)
  })
  it('flags what would look wrong: /pages/…, a draft page, a deleted collection, a link with no address', () => {
    const problems = menuProblems([
      { id: 'old', label: 'Old', url: '/pages/about' },
      { id: 'draft', label: 'Soon', url: '/soon' },
      { id: 'gone', label: 'Gone', type: 'collection', resourceId: 'deleted', url: '/collections/x' },
      { id: 'top', label: 'Top', url: '#' },
      { id: 'empty', label: 'Empty', type: 'custom', url: '#', parentId: 'top' },
    ], [{ id: 'kept', name: 'Kept' }], [{ title: 'Soon', handle: 'soon', status: 'DRAFT' }])
    assert.deepEqual(problems.map(p => p.id), ['old', 'draft', 'gone', 'empty'])
  })
  it('the app endpoint: GET with content.view, PUT with content.manage; the web editor uses the same problem check', () => {
    const route = readFileSync('app/api/mobile/v1/navigation/route.ts', 'utf8')
    assert.match(route, /export async function GET[\s\S]*?requirePermission\('content\.view'\)/)
    assert.match(route, /export async function PUT[\s\S]*?requirePermission\('content\.manage'\)/)
    assert.match(readFileSync('components/navigation-editor-pro.tsx', 'utf8'), /menuProblems\(items, collections, pages\)/)
  })
  it('saving with no design draft copies the live design unchanged, so Publish changes only the menu', () => {
    const lib = readFileSync('lib/navigation-admin.ts', 'utf8')
    assert.match(lib, /if \(value\('theme\.draft'\) == null\)/)
    assert.match(lib, /const theme = value\('theme\.config'\) \?\? JSON\.stringify\(state!\.theme\)/)
  })
})
