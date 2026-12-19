'use client'

import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { trackAddToCart } from '@/lib/tracking-events'
import { config } from '@/lib/config'
import { applyCartValidation, type CartLineCheck } from '@/lib/cart-sync'
import { useI18n } from '@/components/lang-provider'

export type CartItem = {
  productId: string
  variantId?: string | null
  name: string
  sku: string
  price: number
  image?: string
  quantity: number
  // Set when the line was added as part of a bundle (Products › Bundles); checkout prices the
  // bundle again on the server, so this only groups the lines.
  bundleId?: string | null
}

// What the "Added to cart" bar shows (components/cart-added-bar.tsx): the last line added, and how many lines
// were added together (Frequently bought together adds several at once). `at` restarts the bar.
export type AddedNotice = { name: string; image?: string; lines: number; at: number }

type CartContextValue = {
  items: CartItem[]
  // announce (default true): show the "Added to cart · View cart" bar. It used to open the whole cart drawer,
  // which took the screen on phones after every add; the drawer now opens from the bar or the cart button.
  addItem: (item: CartItem, announce?: boolean, track?: boolean) => void
  lastAdded: AddedNotice | null
  dismissAdded: () => void
  updateQty: (key: string, qty: number) => void
  removeItem: (key: string) => void
  clear: () => void
  clearSelected: () => void
  count: number
  subtotal: number
  isOpen: boolean
  openCart: () => void
  closeCart: () => void
  toggleCart: () => void
  isSelected: (key: string) => boolean
  toggleSelected: (key: string) => void
  selectAll: () => void
  deselectAll: () => void
  // Checkout just this line (Buy now): every other line stays in the cart, unticked.
  selectOnly: (key: string) => void
  selectedItems: CartItem[]
  selectedCount: number
  selectedSubtotal: number
  // False until the saved cart has been read from this browser (an empty cart before then
  // means "not loaded yet", not "empty").
  ready: boolean
  // What changed when the cart was checked against the store (prices, stock, removed items).
  notices: string[]
  dismissNotices: () => void
}

const CartContext = createContext<CartContextValue | null>(null)
const MAX_QTY = 99
const keyOf = (i: Pick<CartItem, 'productId' | 'variantId' | 'bundleId'>) => `${i.productId}:${i.variantId || 'default'}${i.bundleId ? `:bundle:${i.bundleId}` : ''}`

function sanitizeItems(value: unknown): CartItem[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map(item => ({
      productId: String(item.productId || '').trim(),
      variantId: item.variantId ? String(item.variantId) : null,
      name: String(item.name || 'Product').slice(0, 300),
      sku: String(item.sku || '').slice(0, 120),
      price: Math.max(0, Number.isFinite(Number(item.price)) ? Number(item.price) : 0),
      image: item.image ? String(item.image).slice(0, 2000) : undefined,
      quantity: Math.min(MAX_QTY, Math.max(1, Math.floor(Number(item.quantity) || 1))),
      bundleId: item.bundleId ? String(item.bundleId).slice(0, 64) : null,
    }))
    .filter(item => item.productId && item.sku)
}

function sanitizeSelected(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, boolean> = {}
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) out[key] = val !== false
  return out
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([])
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [ready, setReady] = useState(false)
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem('ecom-cart-v1')
      if (raw) setItems(sanitizeItems(JSON.parse(raw)))
    } catch {
      localStorage.removeItem('ecom-cart-v1')
      setItems([])
    }
    try {
      const raw = localStorage.getItem('ecom-cart-selected-v1')
      if (raw) setSelected(sanitizeSelected(JSON.parse(raw)))
    } catch {
      localStorage.removeItem('ecom-cart-selected-v1')
    } finally {
      setReady(true)
    }
  }, [])

  useEffect(() => {
    if (ready) localStorage.setItem('ecom-cart-v1', JSON.stringify(items))
  }, [items, ready])

  // Check the saved cart against current prices and stock: on load, and whenever a line or a quantity changes.
  // Quantities count too: adding a product that is already in the cart only raises its quantity, and without this
  // a shopper could reach 9 of something with 3 in stock and only find out when placing the order. A short pause
  // lets a run of taps on + make one request.
  const [notices, setNotices] = useState<string[]>([])
  const { t } = useI18n()
  const lineSignature = items.map(i => `${keyOf(i)}=${i.quantity}`).sort().join('|')
  useEffect(() => {
    if (!ready || !lineSignature) return
    let active = true
    const timer = setTimeout(() => {
      const lines = items.map(i => ({ productId: i.productId, variantId: i.variantId || null }))
      fetch('/api/cart/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: lines }) })
        .then(res => (res.ok ? res.json() : null))
        .then((data: { items?: CartLineCheck[] } | null) => {
          if (!active || !Array.isArray(data?.items)) return
          setItems(prev => {
            const { items: next, changes } = applyCartValidation(prev, data.items!, t)
            if (changes.length) setNotices(current => [...new Set([...current, ...changes])])
            return changes.length ? next : prev
          })
        })
        .catch(() => {})
    }, 350)
    return () => { active = false; clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, lineSignature])

  useEffect(() => {
    if (ready) localStorage.setItem('ecom-cart-selected-v1', JSON.stringify(selected))
  }, [selected, ready])

  const [lastAdded, setLastAdded] = useState<AddedNotice | null>(null)
  const openCart = () => { setLastAdded(null); setIsOpen(true) }
  const closeCart = () => setIsOpen(false)
  const toggleCart = () => setIsOpen(prev => !prev)

  const value = useMemo<CartContextValue>(() => ({
    items,
    ready,
    isOpen,
    openCart,
    closeCart,
    toggleCart,
    lastAdded,
    dismissAdded: () => setLastAdded(null),
    addItem: (item: CartItem, announce = true, track = true) => {
      setItems(prev => {
        const safe: CartItem = {
          ...item,
          productId: String(item.productId).trim(),
          variantId: item.variantId || null,
          bundleId: item.bundleId ? String(item.bundleId).slice(0, 64) : null,
          name: String(item.name || 'Product').slice(0, 300),
          sku: String(item.sku || '').slice(0, 120),
          price: Math.max(0, Number.isFinite(Number(item.price)) ? Number(item.price) : 0),
          quantity: Math.min(MAX_QTY, Math.max(1, Math.floor(Number(item.quantity) || 1))),
        }
        if (!safe.productId || !safe.sku) return prev
        const key = keyOf(safe)
        const found = prev.find(x => keyOf(x) === key)
        if (found) return prev.map(x => keyOf(x) === key ? { ...x, quantity: Math.min(MAX_QTY, x.quantity + safe.quantity) } : x)
        return [...prev, safe]
      })
      // track=false: restoring a saved cart (abandoned-cart link) isn't the shopper adding anything.
      if (track && item.productId) trackAddToCart({ id: String(item.productId), name: item.name, price: item.price / 100, quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)) }, config.currency)
      // Lines added within a moment of each other (a bundle, Frequently bought together) make one notice.
      if (announce && !isOpen) {
        const now = Date.now()
        setLastAdded(prev => ({ name: String(item.name || ''), image: item.image, lines: prev && now - prev.at < 600 ? prev.lines + 1 : 1, at: now }))
      }
    },
    updateQty: (key, qty) => setItems(prev => {
      const next = Math.floor(Number(qty) || 0)
      return next <= 0
        ? prev.filter(x => keyOf(x) !== key)
        : prev.map(x => keyOf(x) === key ? { ...x, quantity: Math.min(MAX_QTY, Math.max(1, next)) } : x)
    }),
    removeItem: key => {
      setItems(prev => prev.filter(x => keyOf(x) !== key))
      setSelected(prev => {
        if (!(key in prev)) return prev
        const { [key]: _omit, ...rest } = prev
        return rest
      })
    },
    clear: () => { setItems([]); setSelected({}) },
    clearSelected: () => {
      setItems(prev => prev.filter(x => selected[keyOf(x)] === false))
      setSelected(prev => {
        const rest: Record<string, boolean> = {}
        for (const [key, val] of Object.entries(prev)) if (val === false) rest[key] = val
        return rest
      })
    },
    count: items.reduce((a, b) => a + b.quantity, 0),
    subtotal: items.reduce((a, b) => a + b.price * b.quantity, 0),
    isSelected: key => selected[key] !== false,
    toggleSelected: key => setSelected(prev => ({ ...prev, [key]: prev[key] === false })),
    selectAll: () => setSelected(Object.fromEntries(items.map(x => [keyOf(x), true]))),
    deselectAll: () => setSelected(Object.fromEntries(items.map(x => [keyOf(x), false]))),
    selectOnly: key => setSelected({ ...Object.fromEntries(items.map(x => [keyOf(x), false])), [key]: true }),
    selectedItems: items.filter(x => selected[keyOf(x)] !== false),
    selectedCount: items.filter(x => selected[keyOf(x)] !== false).reduce((a, b) => a + b.quantity, 0),
    selectedSubtotal: items.filter(x => selected[keyOf(x)] !== false).reduce((a, b) => a + b.price * b.quantity, 0),
    notices,
    dismissNotices: () => setNotices([]),
  }), [items, ready, isOpen, selected, notices, lastAdded])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const c = useContext(CartContext)
  if (!c) throw new Error('useCart must be used within CartProvider')
  return c
}

export { keyOf }
