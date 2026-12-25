import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUnread, loadNotices, markSeen, parseSeen, type Notice } from '@/lib/admin-notifications'
import { cleanViewHref } from '@/lib/admin-saved-views'

// The notifications center (lib/admin-notifications.ts, docs/admin-notifications-2026-12.md).
const notice = (at: string): Notice => ({ key: 'orders.pending', count: 2, text: '2 new orders to confirm', href: '/admin/orders?view=action', at })

describe('notifications center', () => {
  it('a notice is new until read, and new again when something newer joins it', () => {
    assert.equal(isUnread(notice('2026-12-20T10:00:00.000Z'), {}), true)
    const seen = markSeen({}, ['orders.pending'], new Date('2026-12-20T11:00:00Z'))
    assert.equal(isUnread(notice('2026-12-20T10:00:00.000Z'), seen), false)
    assert.equal(isUnread(notice('2026-12-20T12:00:00.000Z'), seen), true)
  })

  it('keeps only well-formed read marks', () => {
    assert.deepEqual(parseSeen(JSON.stringify({ 'orders.pending': '2026-12-20T11:00:00Z', 'bad key': '2026-12-20T11:00:00Z', 'stock.low': 'nope', 'x.y': 5 })), { 'orders.pending': '2026-12-20T11:00:00.000Z' })
    assert.deepEqual(parseSeen('not json'), {})
    assert.deepEqual(parseSeen([1, 2]), {})
    assert.deepEqual(markSeen({}, ['../x', 'stock.low'], new Date('2026-12-20T00:00:00Z')), { 'stock.low': '2026-12-20T00:00:00.000Z' })
  })

  it('shows nothing to someone without the permissions', async () => {
    assert.deepEqual(await loadNotices(() => false, 'someone'), [])
  })

  it('every notice is behind a permission and opens a real admin page', () => {
    const src = readFileSync('lib/admin-notifications.ts', 'utf8')
    const blocks = [...src.matchAll(/add\('([\w.]+)', async \(\) => \{[\s\S]*?href: '([^']+)'/g)]
    assert.ok(blocks.length >= 9, 'all the sources are there')
    for (const [, perm, href] of blocks) {
      assert.match(perm, /^[a-zA-Z]+\.(view|decide)$/)
      const path = href.split('?')[0]
      assert.ok(existsSync(join('app', path, 'page.tsx')), `${href} has a page`)
      if (href.includes('?')) assert.equal(cleanViewHref(href), href, `${href} uses known filters`)
    }
    assert.match(src, /requestedById: \{ not: me \}/, 'nobody is asked to decide their own approval')
  })

  it('the bell is in the top bar, and the device alerts moved into its panel', () => {
    const nav = readFileSync('components/admin-nav.tsx', 'utf8')
    assert.match(nav, /<AdminNotifications vapidPublicKey=\{vapidPublicKey\} \/>/)
    assert.doesNotMatch(nav, /<OrderAlerts/)
    const bell = readFileSync('components/admin-notifications.tsx', 'utf8')
    assert.match(bell, /<OrderAlerts vapidPublicKey=\{vapidPublicKey\} \/>/)
    assert.match(bell, /aria-label=\{unread \? `Notifications, \$\{unread\} new` : 'Notifications'\}/)
    assert.match(bell, /aria-expanded=\{open\}/)
  })
})
