'use client'

// The till while the internet is down (docs/pos-offline-2026-12.md, till round 5): the product list kept on this
// device to find and scan items, the cash sales kept here until the server has them, and the pending receipt.
// Everything sold offline is sent to /api/pos/sale with its own reference, so a sale sent twice is recorded once.
import type { ReceiptData, ReceiptSettings } from '@/lib/pos-receipt-shared'

const CATALOG_KEY = 'pos.offline.catalog.v1'
const QUEUE_KEY = (terminalId: string) => `pos.offline.queue.v1:${terminalId}`
const FAILED_KEY = (terminalId: string) => `pos.offline.failed.v1:${terminalId}`
// A catalog older than this is still used offline, with a warning: prices may have changed since.
export const CATALOG_STALE_MS = 24 * 60 * 60 * 1000

type CatalogVariant = { id: string; name: string; sku: string; barcode: string | null; price: number; pool: string | null; stock: number | null }
export type CatalogProduct = { id: string; name: string; sku: string; barcode: string | null; price: number; image: string | null; stock: number | null; pool: string | null; pools: Record<string, number>; variants: CatalogVariant[] }
export type Catalog = { at: string; products: CatalogProduct[]; receipt: { settings: ReceiptSettings; timezone: string } | null; stale?: boolean }

// One sale kept on this till: exactly what /api/pos/sale takes for an offline sale, plus what the pending receipt and
// the cashier's list show.
export type QueuedSale = {
  clientRef: string; terminalId: string; cashierId: string
  offline: { madeAt: string; shiftId: string }
  lines: { productId: string; variantId: string | null; quantity: number; unitPrice: number; name: string; sku: string }[]
  discount: number; expectedTotal: number
  tenders: { method: 'CASH' | 'CASH_LBP'; amount: number }[]; rate: number | null; changeCurrency: 'USD' | 'LBP'; note: string
  // Shown on the pending receipt and in the list.
  summary: { cashReceived: number; change: number; changeLbp: number; register: string | null; cashier: string }
}
export type FailedSale = QueuedSale & { error: string; at: string }

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback } catch { return fallback }
}
function write(key: string, value: unknown) {
  // A till whose storage is full must say so: losing a paid sale silently is the one thing this must never do.
  localStorage.setItem(key, JSON.stringify(value))
  changed()
}

// A small store the till's screen reads with useSyncExternalStore: it re-reads after any change made here.
const listeners = new Set<() => void>()
let version = 0
function changed() { version += 1; for (const l of listeners) l() }
export function subscribeOffline(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } }
export const offlineVersion = () => version
// The browser's own online signal.
export function subscribeNetwork(listener: () => void) {
  window.addEventListener('online', listener); window.addEventListener('offline', listener)
  return () => { window.removeEventListener('online', listener); window.removeEventListener('offline', listener) }
}
export const networkOnline = () => navigator.onLine

// ---- The product list ----
const withAge = (c: Catalog | null): Catalog | null => c ? { ...c, stale: Date.now() - Date.parse(c.at) > CATALOG_STALE_MS } : null
export function loadCatalog(): Catalog | null { return withAge(read<Catalog | null>(CATALOG_KEY, null)) }
// The catalog as the screen sees it: read from this device once, then replaced by each refresh.
let current: Catalog | null | undefined
export function catalogSnapshot(): Catalog | null { if (current === undefined) current = loadCatalog(); return current }
export async function refreshCatalog(): Promise<Catalog | null> {
  const res = await fetch('/api/pos/products?catalog=1', { cache: 'no-store' })
  if (!res.ok) return null
  const data = await res.json()
  const catalog: Catalog = { at: data.at || new Date().toISOString(), products: Array.isArray(data.products) ? data.products : [], receipt: data.receipt ?? null }
  current = withAge(catalog)
  try { write(CATALOG_KEY, catalog) } catch { changed() }
  return current
}
const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase()
// The same matches as the server's search (app/api/pos/products): names, SKUs and barcodes, options included.
export function searchCatalog(catalog: Catalog | null, text: string, limit = 40): CatalogProduct[] {
  if (!catalog) return []
  const q = norm(text.trim())
  if (!q) return catalog.products.slice(0, limit)
  const one = q.length === 1
  const hit = (s: string | null | undefined) => one ? norm(s).startsWith(q) : norm(s).includes(q)
  return catalog.products.filter(p => hit(p.name) || hit(p.sku) || hit(p.barcode) || (!one && p.variants.some(v => hit(v.name) || hit(v.sku) || hit(v.barcode)))).slice(0, limit)
}
// A scanned code: an exact barcode or SKU, of an option or a product.
export function exactInCatalog(catalog: Catalog | null, code: string): { product: CatalogProduct; variantId: string | null } | null {
  if (!catalog) return null
  for (const p of catalog.products) {
    const v = p.variants.find(x => x.barcode === code || x.sku === code)
    if (v) return { product: p, variantId: v.id }
  }
  const p = catalog.products.find(x => x.barcode === code || x.sku === code)
  return p ? { product: p, variantId: null } : null
}

// ---- Sales kept on this till ----
export const queuedSales = (terminalId: string) => read<QueuedSale[]>(QUEUE_KEY(terminalId), [])
export const failedSales = (terminalId: string) => read<FailedSale[]>(FAILED_KEY(terminalId), [])
export function keepSale(sale: QueuedSale) {
  const list = queuedSales(sale.terminalId).filter(s => s.clientRef !== sale.clientRef)
  write(QUEUE_KEY(sale.terminalId), [...list, sale])
}
function dropSale(terminalId: string, clientRef: string) {
  write(QUEUE_KEY(terminalId), queuedSales(terminalId).filter(s => s.clientRef !== clientRef))
}
// A failed sale a manager has dealt with (recorded by hand): taken off this till's list.
export function dismissFailed(terminalId: string, clientRef: string) {
  write(FAILED_KEY(terminalId), failedSales(terminalId).filter(s => s.clientRef !== clientRef))
}

export type SyncResult = { sent: { orderNumber: string; flags: string[] }[]; failed: number; offline: boolean; signedOut: boolean }
// Sends every kept sale, oldest first, one at a time. Stops at the first lost connection (the rest wait for the next
// try). A sale the server refuses outright (not a cash sale, not this cashier's register) moves to the failed list for
// a manager: it is never dropped.
let syncing = false
export async function sendKeptSales(terminalId: string, cashierId: string): Promise<SyncResult> {
  const result: SyncResult = { sent: [], failed: 0, offline: false, signedOut: false }
  if (syncing) return result
  syncing = true
  try {
    for (const sale of queuedSales(terminalId).filter(s => s.cashierId === cashierId)) {
      let res: Response
      try {
        res = await fetch('/api/pos/sale', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
          clientRef: sale.clientRef, terminalId: sale.terminalId, offline: sale.offline,
          lines: sale.lines.map(l => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPrice })),
          discount: sale.discount, expectedTotal: sale.expectedTotal, tenders: sale.tenders, rate: sale.rate, changeCurrency: sale.changeCurrency, note: sale.note,
        }) })
      } catch { result.offline = true; break }
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) { result.signedOut = true; break }
      if (res.ok) { dropSale(terminalId, sale.clientRef); result.sent.push({ orderNumber: data.order?.orderNumber ?? '', flags: Array.isArray(data.flags) ? data.flags : [] }); continue }
      // The server is up but having trouble: try again later, keep the order of the queue.
      if (res.status >= 500 || res.status === 429) break
      write(FAILED_KEY(terminalId), [...failedSales(terminalId).filter(s => s.clientRef !== sale.clientRef), { ...sale, error: data.error || `Refused (${res.status})`, at: new Date().toISOString() }])
      dropSale(terminalId, sale.clientRef)
      result.failed += 1
    }
  } finally { syncing = false }
  return result
}

// The receipt for a sale kept offline: the shop's own template, marked as not yet sent.
export function pendingReceipt(sale: QueuedSale, catalog: Catalog | null, currency: string): ReceiptData | null {
  const r = catalog?.receipt
  if (!r) return null
  const { paper, ...store } = r.settings
  const subtotal = sale.lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0)
  const lbpIn = sale.tenders.filter(t => t.method === 'CASH_LBP').reduce((n, t) => n + t.amount, 0)
  const usdIn = sale.tenders.filter(t => t.method === 'CASH').reduce((n, t) => n + t.amount, 0)
  return {
    orderId: sale.clientRef, number: `PENDING-${sale.clientRef.slice(-6).toUpperCase()}`, createdAt: sale.offline.madeAt, timezone: r.timezone,
    cashier: sale.summary.cashier, register: sale.summary.register,
    store: { ...store, header: [store.header, 'Made while the internet was down: this sale gets its number when it is sent.'].filter(Boolean).join('\n') }, paper,
    items: sale.lines.map(l => ({ name: l.name, sku: l.sku, quantity: l.quantity, unitPrice: l.unitPrice, total: l.unitPrice * l.quantity })),
    subtotal, discount: sale.discount, total: sale.expectedTotal, currency,
    payments: sale.tenders.map(t => t.method === 'CASH_LBP' ? { label: 'Cash LBP', amount: sale.rate ? Math.floor(t.amount * 100 / sale.rate) : 0, lbp: t.amount } : { label: 'Cash USD', amount: t.amount, lbp: null }),
    received: { usd: usdIn, lbp: lbpIn }, change: { currency: sale.changeCurrency, cents: sale.summary.change, lbp: sale.summary.changeLbp },
    rate: sale.rate, lbpTotal: null, customer: null, refunded: false, link: '', returns: [], exchangeFrom: null, giftCards: [],
  } as ReceiptData
}
