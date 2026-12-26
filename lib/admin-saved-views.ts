// Saved views (docs/admin-saved-views-2026-12.md): a list page's filters live in its address (?view=prepare&q=…),
// so a staff member can save the filters they use often under a name and open them again in one click, from the
// page, the sidebar or Ctrl K. Views are personal and kept on the staff account (app/api/admin/saved-views).
//
// Only the list pages below, and only their listed filters, can be saved: anything else in a saved address is
// dropped, so a saved view can never point outside the admin's list pages.

type Param = readonly string[] | 'text' | 'id' | 'day'

export type ListPage = { path: string; label: string; params: Record<string, Param>; defaults: Record<string, string> }

export const LIST_PAGES: readonly ListPage[] = [
  { path: '/admin/orders', label: 'Orders', params: { view: ['action', 'prepare', 'delivery', 'done', 'closed', 'all'], q: 'text', day: 'day' }, defaults: { view: 'all', q: '', day: '' } },
  { path: '/admin/products', label: 'Products', params: { status: ['ALL', 'ACTIVE', 'DRAFT', 'ARCHIVED'], sort: ['updated_desc', 'created_desc', 'name_asc', 'name_desc', 'price_asc', 'price_desc'], q: 'text' }, defaults: { status: 'ALL', sort: 'updated_desc', q: '' } },
  { path: '/admin/inventory', label: 'Inventory', params: { stock: ['ALL', 'IN_STOCK', 'LOW', 'OUT'], location: 'id', q: 'text' }, defaults: { stock: 'ALL', location: 'ALL', q: '' } },
  { path: '/admin/customers', label: 'Customers', params: { status: ['ALL', 'ACTIVE', 'DISABLED'], tag: 'text', q: 'text' }, defaults: { status: 'ALL', tag: '', q: '' } },
  { path: '/admin/purchase-orders', label: 'Purchase orders', params: { status: ['ALL', 'DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] }, defaults: { status: 'ALL' } },
  { path: '/admin/receivables', label: 'Customer accounts', params: { show: ['owing', 'overdue', 'all'], q: 'text' }, defaults: { show: 'owing', q: '' } },
  { path: '/admin/payables', label: 'Supplier bills', params: { tab: ['suppliers', 'bills', 'payments'], bills: ['open', 'overdue', 'all'] }, defaults: { tab: 'suppliers', bills: 'open' } },
  { path: '/admin/reviews', label: 'Reviews', params: { tab: ['all', 'pending', 'approved', 'featured'], q: 'text' }, defaults: { tab: 'all', q: '' } },
]

export const listPage = (path: string) => LIST_PAGES.find(p => p.path === path) ?? null

const TEXT_MAX = 80

function cleanValue(rule: Param, raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value) return null
  if (rule === 'text') return value.slice(0, TEXT_MAX)
  if (rule === 'id') return /^[A-Za-z0-9_-]{1,40}$/.test(value) ? value : null
  // A calendar day (YYYY-MM-DD), as the Home revenue chart links to it.
  if (rule === 'day') return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) ? value : null
  return rule.includes(value) ? value : null
}

// A list page's filters from its address: every filter, the default where the address has none or a bad value.
export function readFilters(path: string, search: URLSearchParams | Record<string, string | string[] | undefined>): Record<string, string> {
  const page = listPage(path)
  if (!page) return {}
  const get = (key: string) => search instanceof URLSearchParams ? search.get(key) : (v => Array.isArray(v) ? v[0] : v)(search[key])
  return Object.fromEntries(Object.entries(page.params).map(([key, rule]) => [key, cleanValue(rule, get(key)) ?? page.defaults[key] ?? '']))
}

// The query string for a set of filters: only the ones that differ from the page's defaults, in a fixed order.
export function filtersQuery(path: string, filters: Record<string, string>): string {
  const page = listPage(path)
  if (!page) return ''
  const out = new URLSearchParams()
  for (const [key, rule] of Object.entries(page.params)) {
    const value = cleanValue(rule, filters[key])
    if (value !== null && value !== (page.defaults[key] ?? '')) out.set(key, value)
  }
  return out.toString()
}

// A saved address made safe: a known list page plus only its known filters, or null.
export function cleanViewHref(href: unknown): string | null {
  if (typeof href !== 'string' || !href.startsWith('/admin/') || href.length > 400) return null
  let url: URL
  try { url = new URL(href, 'https://admin.invalid') } catch { return null }
  if (url.origin !== 'https://admin.invalid') return null
  const page = listPage(url.pathname.replace(/\/+$/, ''))
  if (!page) return null
  const query = filtersQuery(page.path, readFilters(page.path, url.searchParams))
  return query ? `${page.path}?${query}` : null
}

export type SavedView = { id: string; name: string; href: string }
export const MAX_SAVED_VIEWS = 30
export const savedViewsKey = (userId: string) => `admin.savedViews:${userId}`

export function parseSavedViews(value: unknown): SavedView[] {
  let list: unknown = value
  if (typeof value === 'string') { try { list = JSON.parse(value) } catch { return [] } }
  if (!Array.isArray(list)) return []
  const out: SavedView[] = []
  const ids = new Set<string>()
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const { id, name, href } = raw as Record<string, unknown>
    const cleanId = typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id) ? id : null
    const cleanName = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    const cleanHref = cleanViewHref(href)
    if (!cleanId || !cleanName || !cleanHref || ids.has(cleanId)) continue
    ids.add(cleanId)
    out.push({ id: cleanId, name: cleanName, href: cleanHref })
    if (out.length >= MAX_SAVED_VIEWS) break
  }
  return out
}

export const viewPath = (href: string) => href.split('?')[0]
