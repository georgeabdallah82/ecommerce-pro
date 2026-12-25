'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Bookmark, LayoutGrid } from 'lucide-react'
import Link from '@/components/admin-link'
import { DEFAULT_HOME, HOME_BLOCKS, type HomeBlockId, type HomeLayout } from '@/lib/admin-home-layout'
import { LIST_PAGES, viewPath } from '@/lib/admin-saved-views'
import AdminFormDialog, { DialogError } from './admin-form-dialog'
import { useSavedViews } from './admin-saved-views'
import { useToast } from './admin-toast'
import ui from './admin-ui.module.css'
import styles from './admin-home-blocks.module.css'

// The Home page's own blocks (docs/admin-custom-home-2026-12.md).

// "My saved views": this person's saved list views (components/admin-saved-views.tsx). Nothing when there are none.
export function HomeSavedViews() {
  const { views } = useSavedViews()
  if (!views.length) return null
  return (
    <nav className={styles.views} aria-label="My saved views">
      <span className={styles.viewsLabel}><Bookmark size={14} aria-hidden="true" /> My saved views</span>
      {views.map(v => <Link key={v.id} className={styles.view} href={v.href}>{v.name}<small>{LIST_PAGES.find(p => p.path === viewPath(v.href))?.label}</small></Link>)}
    </nav>
  )
}

// "Customize Home": show or hide each block and move it up or down. Saved on the staff account.
export function HomeCustomizer({ layout }: { layout: HomeLayout }) {
  const [open, setOpen] = useState(false)
  const [order, setOrder] = useState<HomeBlockId[]>(layout.order)
  const [hidden, setHidden] = useState<HomeBlockId[]>(layout.hidden)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const router = useRouter()
  const toast = useToast()

  function start() { setOrder(layout.order); setHidden(layout.hidden); setError(''); setOpen(true) }
  function move(i: number, by: -1 | 1) {
    const j = i + by
    if (j < 0 || j >= order.length) return
    const next = [...order];[next[i], next[j]] = [next[j], next[i]]
    setOrder(next)
  }
  async function save(value: HomeLayout) {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/home-layout', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) })
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not save your Home')
      setOpen(false); toast('Your Home is saved.'); router.refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your Home') } finally { setBusy(false) }
  }

  return <>
    <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} onClick={start}><LayoutGrid size={16} aria-hidden="true" /> Customize Home</button>
    <AdminFormDialog open={open} eyebrow="YOUR HOME" title="Customize Home" description="Choose what your Home shows and in what order. It is yours alone and the same on every device." busy={busy} onClose={() => setOpen(false)}>
      <div className={styles.body}>
      <ol className={styles.list}>
        {order.map((id, i) => {
          const block = HOME_BLOCKS.find(b => b.id === id)!
          const shown = !hidden.includes(id)
          return <li key={id} className={`${styles.row}${shown ? '' : ` ${styles.rowOff}`}`}>
            <span className={styles.pick}>
              <input id={`home-block-${id}`} type="checkbox" checked={shown} onChange={() => setHidden(h => shown ? [...h, id] : h.filter(x => x !== id))} data-autofocus={i === 0 ? true : undefined} aria-describedby={`home-block-${id}-hint`} />
              <span><label htmlFor={`home-block-${id}`}><strong>{block.label}</strong></label><small id={`home-block-${id}-hint`}>{block.hint}</small></span>
            </span>
            <span className={styles.moves}>
              <button type="button" className={ui.iconBtn} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${block.label} up`}><ArrowUp size={15} aria-hidden="true" /></button>
              <button type="button" className={ui.iconBtn} onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label={`Move ${block.label} down`}><ArrowDown size={15} aria-hidden="true" /></button>
            </span>
          </li>
        })}
      </ol>
      <p className={`${ui.muted} ${styles.note}`}>Blocks about money, stock or staff activity show only to people allowed to see them.</p>
      <DialogError error={error} />
      <div className={styles.actions}>
        <button type="button" className={`${ui.btn} ${ui.btnGhost}`} disabled={busy} onClick={() => void save(DEFAULT_HOME)}>Back to the standard Home</button>
        <span className={styles.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSecondary}`} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className={ui.btn} disabled={busy} onClick={() => void save({ order, hidden })}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      </div>
    </AdminFormDialog>
  </>
}
