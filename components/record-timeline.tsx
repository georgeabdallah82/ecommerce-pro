'use client'

import { useCallback, useEffect, useState } from 'react'
import { Banknote, CircleDot, FileEdit, Mail, MessageSquare, Package, UserRound, Wallet } from 'lucide-react'
import Link from '@/components/admin-link'
import { fetchRead } from '@/lib/retry-fetch'
import { formatAdminDate, formatAdminDateTime } from '@/lib/admin-datetime'
import type { TimelineEntry, TimelineKind } from '@/lib/record-timeline'
import styles from './record-timeline.module.css'

// One record's timeline (docs/admin-record-timeline-2026-12.md): loads itself from /api/admin/timeline, grouped by
// day, newest first. `refreshKey` reloads it after the page changes the record.

const ICON: Record<TimelineKind, typeof CircleDot> = { status: CircleDot, payment: Banknote, email: Mail, note: MessageSquare, change: FileEdit, order: Package, money: Wallet, account: UserRound }
const KIND_WORD: Record<TimelineKind, string> = { status: 'Status', payment: 'Payment', email: 'Email', note: 'Note', change: 'Change', order: 'Order', money: 'Money', account: 'Account' }
const FIRST = 15

export default function RecordTimeline({ type, id, timezone, refreshKey, title = 'Timeline', headingLevel = 2 }: { type: 'order' | 'customer' | 'supplier'; id: string; timezone?: string; refreshKey?: unknown; title?: string | null; headingLevel?: 2 | 3 }) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await fetchRead(`/api/admin/timeline?type=${type}&id=${encodeURIComponent(id)}`, { cache: 'no-store', signal })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not load the timeline')
      setEntries(d.entries || []); setError('')
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : 'Could not load the timeline') }
  }, [type, id])

  useEffect(() => {
    const c = new AbortController()
    const t = setTimeout(() => { void load(c.signal) }, 0)
    return () => { clearTimeout(t); c.abort() }
  }, [load, refreshKey])

  const Heading = headingLevel === 3 ? 'h3' : 'h2'
  const shown = entries ? (all ? entries : entries.slice(0, FIRST)) : []
  const days: Array<{ day: string; items: TimelineEntry[] }> = []
  for (const e of shown) {
    const day = formatAdminDate(e.at, timezone)
    const last = days[days.length - 1]
    if (last && last.day === day) last.items.push(e); else days.push({ day, items: [e] })
  }

  return (
    // title={null}: the page's own panel already has the heading.
    <section className={styles.wrap} {...(title ? { 'aria-labelledby': `timeline-${type}-${id}` } : { 'aria-label': 'Timeline' })}>
      {title && <Heading id={`timeline-${type}-${id}`} className={styles.title}>{title}</Heading>}
      {error ? <p className={styles.error} role="alert">{error} <button type="button" className={styles.more} onClick={() => void load()}>Try again</button></p>
        : !entries ? <p className={styles.muted}>Loading…</p>
        : !entries.length ? <p className={styles.muted}>Nothing recorded yet.</p>
        : <>
          {days.map(d => <div key={d.day} className={styles.day}>
            <div className={styles.dayLabel}>{d.day}</div>
            <ol className={styles.list}>
              {d.items.map(e => {
                const Icon = ICON[e.kind] ?? CircleDot
                const time = formatAdminDateTime(e.at, timezone, { timeStyle: 'short' })
                return <li key={e.id} className={`${styles.item} ${styles[`k_${e.kind}`] ?? ''}`}>
                  <span className={styles.icon} aria-hidden="true"><Icon size={14} /></span>
                  <div className={styles.body}>
                    <div className={styles.line}>
                      <span className={styles.srOnly}>{KIND_WORD[e.kind]}: </span>
                      {e.href ? <Link href={e.href} className={styles.link}>{e.title}</Link> : <strong className={styles.what}>{e.title}</strong>}
                    </div>
                    {e.detail && <p className={styles.detail}>{e.detail}</p>}
                    <small className={styles.meta}>{time}{e.who ? ` · by ${e.who}` : ''}</small>
                  </div>
                </li>
              })}
            </ol>
          </div>)}
          {entries.length > FIRST && <button type="button" className={styles.more} onClick={() => setAll(a => !a)}>{all ? 'Show less' : `Show all ${entries.length}`}</button>}
        </>}
    </section>
  )
}
