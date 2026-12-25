'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Bell, CheckCheck } from 'lucide-react'
import Link from '@/components/admin-link'
import OrderAlerts from '@/components/order-alerts'
import { fetchRead } from '@/lib/retry-fetch'
import styles from './admin-notifications.module.css'

// The notifications center (docs/admin-notifications-2026-12.md): a bell in the top bar with how many notices are new,
// and a panel listing what is waiting (orders to confirm, approvals, low stock, overdue bills, ...). Opening a notice
// marks it read. Push alerts for this device (components/order-alerts.tsx) are switched on and off at the bottom.

type Item = { key: string; count: number; text: string; href: string; at: string; tone?: 'warn' | 'danger'; unread: boolean }
type Data = { items: Item[]; unread: number }

function ago(at: string, now: number) {
  const t = Date.parse(at)
  if (!t) return ''
  const min = Math.max(0, Math.round((now - t) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d < 30 ? `${d} day${d === 1 ? '' : 's'} ago` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export default function AdminNotifications({ vapidPublicKey }: { vapidPublicKey?: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(0)
  const panelId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const pathname = usePathname()

  const load = useCallback(async () => {
    try {
      const r = await fetchRead('/api/admin/notifications', { cache: 'no-store' })
      if (r.ok) { setData(await r.json()); setNow(Date.now()) }
    } catch { /* offline: keep what we have */ }
  }, [])

  // On every page change, every minute while the tab is visible, and when the tab comes back.
  useEffect(() => {
    const first = setTimeout(() => { void load() }, 0)
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [load, pathname])

  // Escape or a click outside closes the panel; Escape puts focus back on the bell.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus() } }
    const onDown = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown) }
  }, [open])

  async function markRead(keys?: string[]) {
    setData(d => d && ({ items: d.items.map(i => !keys || keys.includes(i.key) ? { ...i, unread: false } : i), unread: keys ? d.items.filter(i => i.unread && !keys.includes(i.key)).length : 0 }))
    try {
      const r = await fetch('/api/admin/notifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(keys ? { keys } : {}) })
      if (r.ok) setData(await r.json())
    } catch { /* it is read here; the server catches up next time */ }
  }

  const unread = data?.unread ?? 0
  const items = data?.items ?? []
  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.bell}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}
        title="Notifications"
        onClick={() => { setOpen(o => !o); if (!open) { setNow(Date.now()); void load() } }}
      >
        <Bell size={17} aria-hidden="true" />
        {unread > 0 && <span className={styles.badge} aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && <section id={panelId} className={styles.panel} aria-label="Notifications">
        <header className={styles.head}>
          <h2 className={styles.title}>Notifications</h2>
          {unread > 0 && <button type="button" className={styles.markAll} onClick={() => void markRead()}><CheckCheck size={14} aria-hidden="true" /> Mark all as read</button>}
        </header>
        {!data ? <p className={styles.empty}>Loading…</p> : items.length === 0 ? <p className={styles.empty}>Nothing is waiting for you. All caught up.</p> : (
          <ul className={styles.list}>
            {items.map(i => <li key={i.key}>
              <Link href={i.href} className={`${styles.item}${i.unread ? ` ${styles.itemUnread}` : ''}`} onClick={() => { setOpen(false); if (i.unread) void markRead([i.key]) }}>
                <span className={`${styles.dot}${i.tone === 'danger' ? ` ${styles.dotDanger}` : i.tone === 'warn' ? ` ${styles.dotWarn}` : ''}`} aria-hidden="true" />
                <span className={styles.text}>{i.text}{i.unread && <span className={styles.srOnly}> (new)</span>}</span>
                <small className={styles.when}>{ago(i.at, now)}</small>
              </Link>
            </li>)}
          </ul>
        )}
        {vapidPublicKey && <footer className={styles.foot}>
          <span className={styles.footLabel}>Alerts on this device</span>
          <OrderAlerts vapidPublicKey={vapidPublicKey} />
        </footer>}
      </section>}
    </div>
  )
}
