'use client'

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  APPEARANCE_CHANGE_EVENT, APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE, LEGACY_THEME_KEY,
  normalizeAppearance, parseAppearance, resolveTheme, sameAppearance, type AdminAppearance,
} from '@/lib/admin-appearance'

// Applies the signed-in staff member's appearance to the admin (lib/admin-appearance.ts) and keeps it saved:
// on <html> as data-admin-theme / data-admin-reflections / data-admin-motion / data-admin-bg and the --lg-i
// intensity (0-1), which every Liquid Glass token derives from (app/admin/admin-glass.css). The storefront has
// none of the selectors these feed, so nothing here can change it.

type Ctx = { appearance: AdminAppearance; resolved: 'light' | 'dark'; update: (patch: Partial<AdminAppearance>) => void; reset: () => void; saving: 'idle' | 'saving' | 'saved' | 'error' }
const AppearanceContext = createContext<Ctx | null>(null)

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const prefersDark = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches

export function applyAppearance(a: AdminAppearance) {
  const root = document.documentElement
  const theme = resolveTheme(a.theme, prefersDark())
  root.dataset.adminTheme = theme
  root.style.colorScheme = theme
  root.style.setProperty('--lg-i', String(a.glass / 100))
  const flag = (name: string, on: boolean) => { if (on) delete root.dataset[name]; else root.dataset[name] = 'off' }
  flag('adminReflections', a.reflections)
  flag('adminMotion', a.motion)
  flag('adminBg', a.background)
  return theme
}

// This browser's copy, and whether it is only the older Light/Dark toggle's key.
function readLocal(): { value: AdminAppearance; legacy: boolean } | null {
  try {
    const saved = parseAppearance(window.localStorage.getItem(APPEARANCE_STORAGE_KEY))
    if (saved) return { value: saved, legacy: false }
    const legacy = window.localStorage.getItem(LEGACY_THEME_KEY)
    return legacy === 'dark' || legacy === 'light' ? { value: { ...DEFAULT_APPEARANCE, theme: legacy }, legacy: true } : null
  } catch { return null }
}
function writeLocal(a: AdminAppearance) {
  try { window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(a)) } catch {}
}

export function AdminAppearanceProvider({ initial, children }: { initial: AdminAppearance | null; children: ReactNode }) {
  // The saved row wins (it follows the person to every device); then this browser's copy; then the defaults.
  const [appearance, setAppearance] = useState<AdminAppearance>(() => initial ?? DEFAULT_APPEARANCE)
  const [resolved, setResolved] = useState<'light' | 'dark'>('light')
  const [saving, setSaving] = useState<Ctx['saving']>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(appearance)

  const save = useCallback((a: AdminAppearance, delay = 450) => {
    if (timer.current) clearTimeout(timer.current)
    setSaving('saving')
    // Dragging the slider sends one request when it stops, not one per step.
    timer.current = setTimeout(() => {
      fetch('/api/admin/appearance', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a) })
        .then(r => setSaving(r.ok ? 'saved' : 'error'))
        .catch(() => setSaving('error'))
    }, delay)
  }, [])

  useIsoLayoutEffect(() => {
    const local = readLocal()
    // Every change is saved to the person's row, so a browser copy with no row behind it is not a choice: it is
    // an old default (Balanced, before Subtle became the default) and is dropped. Only the older Light/Dark toggle's
    // choice is kept and saved, once, after the page has settled. Never a request on an ordinary page load.
    let start = initial ?? (local?.legacy ? local.value : DEFAULT_APPEARANCE)
    if (!initial && local?.legacy && !sameAppearance(normalizeAppearance(local.value), DEFAULT_APPEARANCE)) save(normalizeAppearance(local.value), 2500)
    start = normalizeAppearance(start)
    latest.current = start
    setAppearance(start)
    writeLocal(start)
    setResolved(applyAppearance(start))
  }, [])

  // "System": follow the device when it switches between light and dark.
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const onChange = () => { if (latest.current.theme === 'system') setResolved(applyAppearance(latest.current)) }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Another tab changed it: follow.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== APPEARANCE_STORAGE_KEY) return
      const next = parseAppearance(e.newValue)
      if (!next || sameAppearance(next, latest.current)) return
      latest.current = next
      setAppearance(next)
      setResolved(applyAppearance(next))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const commit = useCallback((next: AdminAppearance) => {
    if (sameAppearance(next, latest.current)) return
    latest.current = next
    setAppearance(next)
    writeLocal(next)
    setResolved(applyAppearance(next))
    window.dispatchEvent(new Event(APPEARANCE_CHANGE_EVENT))
    save(next)
  }, [save])

  const update = useCallback((patch: Partial<AdminAppearance>) => commit(normalizeAppearance({ ...latest.current, ...patch })), [commit])
  const reset = useCallback(() => commit(DEFAULT_APPEARANCE), [commit])

  const value = useMemo(() => ({ appearance, resolved, update, reset, saving }), [appearance, resolved, update, reset, saving])
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
}

export function useAdminAppearance() {
  const ctx = useContext(AppearanceContext)
  if (!ctx) throw new Error('useAdminAppearance must be used inside AdminAppearanceProvider')
  return ctx
}
