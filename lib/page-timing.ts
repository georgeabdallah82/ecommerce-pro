// How long admin pages take (Website status > Slowest pages). worker.ts times every admin page a staff member
// opens (a full load or an in-app move between pages), from the request until the last byte of the page, with the
// database's share (lib/db-request-stats.ts), and keeps per-page figures for each UTC day in one small file.
// Pure functions only: the Worker writes the file, the store reads it, the tests run these directly.

export const PAGE_TIMING_KEY = 'ops/page-timing.json'
export const TIMING_DAYS_KEPT = 8
const SAMPLES_KEPT = 40 // recent durations per page and day, for the "slowest 1 in 20"
const PAGES_KEPT = 120

export type PageDay = { n: number; ms: number; db: number; samples: number[] }
export type PageTiming = { days: Record<string, Record<string, PageDay>> }

// One label per screen: record ids (cuids, uuids, numbers) become [id], so every order counts as one page.
export function pageKey(pathname: string) {
  const parts = pathname.split('/').map(p => (/^[a-z0-9]{20,}$/i.test(p) || /^[0-9a-f-]{32,36}$/i.test(p) || /^\d+$/.test(p) ? '[id]' : p))
  return (parts.join('/').replace(/\/+$/, '') || '/').slice(0, 100)
}

// Admin pages a person waits on: GET, under /admin, not files or the sign-in page, and either a full page load
// (HTML) or Next's in-app page move (RSC request).
export function countsAsPageView(method: string, pathname: string, accept: string, rsc: boolean) {
  if (method !== 'GET' || !pathname.startsWith('/admin') || pathname.startsWith('/admin/login')) return false
  if (/\.[a-z0-9]{2,5}$/i.test(pathname)) return false
  return rsc || accept.includes('text/html')
}

export function parsePageTiming(text: string | null | undefined): PageTiming {
  try {
    const raw = JSON.parse(String(text ?? ''))
    if (!raw || typeof raw !== 'object' || typeof raw.days !== 'object') return { days: {} }
    const days: PageTiming['days'] = {}
    for (const [day, pages] of Object.entries(raw.days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !pages || typeof pages !== 'object') continue
      days[day] = {}
      for (const [page, v] of Object.entries(pages as Record<string, any>)) {
        if (!v || typeof v.n !== 'number' || typeof v.ms !== 'number') continue
        days[day][page] = { n: v.n, ms: v.ms, db: Number(v.db) || 0, samples: Array.isArray(v.samples) ? v.samples.filter((x: unknown) => typeof x === 'number').slice(-SAMPLES_KEPT) : [] }
      }
    }
    return { days }
  } catch {
    return { days: {} }
  }
}

export function notePageView(state: PageTiming, now: number, page: string, ms: number, dbMs: number): PageTiming {
  const today = new Date(now).toISOString().slice(0, 10)
  const oldest = new Date(now - (TIMING_DAYS_KEPT - 1) * 86_400_000).toISOString().slice(0, 10)
  const days = Object.fromEntries(Object.entries(state.days).filter(([d]) => d >= oldest && d <= today))
  const pages = { ...days[today] }
  if (!pages[page] && Object.keys(pages).length >= PAGES_KEPT) return { days }
  const prev = pages[page] || { n: 0, ms: 0, db: 0, samples: [] }
  pages[page] = { n: prev.n + 1, ms: prev.ms + Math.max(0, ms), db: prev.db + Math.max(0, Math.min(dbMs, ms)), samples: [...prev.samples, Math.round(ms)].slice(-SAMPLES_KEPT) }
  days[today] = pages
  return { days }
}

export type SlowPage = { page: string; visits: number; typicalMs: number; slowMs: number; dbShare: number }

// The slowest pages over the last `days` UTC days: typical = middle of the recent samples, slow = the 95th
// percentile, sorted by typical time. Pages seen fewer than `minVisits` times are left out (one cold start isn't
// a pattern).
export function slowestPages(state: PageTiming, now: number, days = 7, limit = 5, minVisits = 3): SlowPage[] {
  const from = new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10)
  const merged = new Map<string, { n: number; ms: number; db: number; samples: number[] }>()
  for (const [day, pages] of Object.entries(state.days)) {
    if (day < from) continue
    for (const [page, v] of Object.entries(pages)) {
      const m = merged.get(page) || { n: 0, ms: 0, db: 0, samples: [] }
      merged.set(page, { n: m.n + v.n, ms: m.ms + v.ms, db: m.db + v.db, samples: [...m.samples, ...v.samples] })
    }
  }
  const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : 0 }
  return [...merged.entries()]
    .filter(([, v]) => v.n >= minVisits && v.samples.length)
    .map(([page, v]) => ({ page, visits: v.n, typicalMs: pct(v.samples, 0.5), slowMs: pct(v.samples, 0.95), dbShare: v.ms ? Math.round((v.db / v.ms) * 100) : 0 }))
    .sort((a, b) => b.typicalMs - a.typicalMs)
    .slice(0, limit)
}

// A plain name for a timed page: the admin menu's own label when the path is a menu page, "Order", "Product" and
// so on for a record page, else the path.
// Pages reached from inside another page rather than the menu.
const PAGE_NAMES: Record<string, string> = { '/admin/website-status': 'Website status', '/admin/launch': 'Launch checklist', '/admin/orders/new': 'New order', '/admin/products/new': 'New product', '/admin/orders/deliveries': 'Delivery sheet', '/admin/orders/unfinished': 'Unfinished checkouts' }
const RECORD_NAMES: Record<string, string> = { orders: 'An order', products: 'A product', customers: 'A customer', collections: 'A collection', 'purchase-orders': 'A purchase order' }
export function pageName(page: string, menu: Array<{ href: string; label: string }>) {
  const exact = menu.find(item => item.href === page)
  if (exact) return exact.label
  if (PAGE_NAMES[page]) return PAGE_NAMES[page]
  const m = /^\/admin\/([a-z-]+)\/\[id\]$/.exec(page)
  if (m && RECORD_NAMES[m[1]]) return RECORD_NAMES[m[1]]
  return page
}
