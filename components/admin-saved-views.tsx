'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Bookmark, Check, Plus, X } from 'lucide-react'
import Link from '@/components/admin-link'
import { MAX_SAVED_VIEWS, filtersQuery, viewPath, type SavedView } from '@/lib/admin-saved-views'
import { useToast } from './admin-toast'
import styles from './admin-saved-views.module.css'

// Saved views (docs/admin-saved-views-2026-12.md). The provider holds the signed-in person's views for the sidebar,
// Ctrl K and each list page's bar; changes are saved on their account.

type Ctx = { views: SavedView[]; save: (name: string, href: string) => Promise<boolean>; remove: (id: string) => Promise<void> }
const SavedViewsContext = createContext<Ctx>({ views: [], save: async () => false, remove: async () => undefined })
export const useSavedViews = () => useContext(SavedViewsContext)

async function put(views: SavedView[]) {
  const r = await fetch('/api/admin/saved-views', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ views }) })
  if (!r.ok) throw new Error('Could not save your views')
}

export function SavedViewsProvider({ initial, children }: { initial: SavedView[]; children: React.ReactNode }) {
  const [views, setViews] = useState(initial)
  const latest = useRef(views)
  useEffect(() => { latest.current = views }, [views])
  const save = useCallback(async (name: string, href: string) => {
    const previous = latest.current
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const next = [...previous.filter(v => v.href !== href), { id, name, href }].slice(-MAX_SAVED_VIEWS)
    setViews(next)
    try { await put(next); return true } catch { setViews(previous); return false }
  }, [])
  const remove = useCallback(async (id: string) => {
    const previous = latest.current
    const next = previous.filter(v => v.id !== id)
    setViews(next)
    try { await put(next) } catch { setViews(previous) }
  }, [])
  const value = useMemo(() => ({ views, save, remove }), [views, save, remove])
  return <SavedViewsContext.Provider value={value}>{children}</SavedViewsContext.Provider>
}

// Keeps a list page's address in step with its filters, so the address can be saved, shared or reloaded.
export function useFiltersInAddress(path: string, filters: Record<string, string>) {
  const query = filtersQuery(path, filters)
  useEffect(() => {
    if (window.location.pathname !== path) return
    if (window.location.search.replace(/^\?/, '') === query) return
    window.history.replaceState(window.history.state, '', `${path}${query ? `?${query}` : ''}${window.location.hash}`)
  }, [path, query])
  return query
}

// The bar above a list: this person's saved views for the page, and "Save view" for the filters showing now.
export function SavedViewsBar({ path, filters }: { path: string; filters: Record<string, string> }) {
  const { views, save, remove } = useSavedViews()
  const toast = useToast()
  const query = useFiltersInAddress(path, filters)
  const here = query ? `${path}?${query}` : ''
  const mine = views.filter(v => viewPath(v.href) === path)
  const already = mine.find(v => v.href === here)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const openerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => { if (naming) inputRef.current?.focus() }, [naming])

  function close() { setNaming(false); setName(''); requestAnimationFrame(() => openerRef.current?.focus()) }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!clean || !here) return
    setBusy(true)
    const ok = await save(clean, here)
    setBusy(false)
    if (ok) { toast(`Saved "${clean}". It's in the sidebar and in search too.`); close() } else toast('Could not save the view. Try again.', 'error')
  }

  if (!mine.length && !here) return null
  return (
    <nav className={styles.bar} aria-label="Saved views">
      <span className={styles.label}><Bookmark size={14} aria-hidden="true" /> Saved views</span>
      {mine.map(v => {
        const on = v.href === here
        return <span key={v.id} className={`${styles.chip}${on ? ` ${styles.chipOn}` : ''}`}>
          <Link href={v.href} className={styles.chipLink} aria-current={on ? 'page' : undefined}>{on && <Check size={13} aria-hidden="true" />}{v.name}</Link>
          <button type="button" className={styles.chipRemove} aria-label={`Remove the saved view ${v.name}`} title="Remove this saved view" onClick={() => { void remove(v.id) }}><X size={13} aria-hidden="true" /></button>
        </span>
      })}
      {here && !already && !naming && <button ref={openerRef} type="button" className={styles.saveBtn} onClick={() => setNaming(true)}><Plus size={14} aria-hidden="true" /> Save this view</button>}
      {naming && <form className={styles.form} onSubmit={submit}>
        <label htmlFor={inputId} className={styles.srOnly}>Name for this view</label>
        <input ref={inputRef} id={inputId} className={styles.input} value={name} onChange={e => setName(e.target.value)} maxLength={60} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close() } }} placeholder="Name, e.g. To prepare in Beirut" required />
        <button type="submit" className={styles.formSave} disabled={busy || !name.trim()}>Save</button>
        <button type="button" className={styles.formCancel} onClick={close}>Cancel</button>
      </form>}
    </nav>
  )
}
