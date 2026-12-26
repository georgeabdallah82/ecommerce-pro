import type { Permission } from '@/lib/permissions'

// The admin's map (docs/admin-redesign-2026-12.md): areas across the top bar, each with its own sidebar of sections.
// Every admin page is listed once here, so the top bar, the sidebar, the browser tab title, the search and "Recent"
// all agree on where a page lives. No database, no React: shared with the layout, the nav and tests.
//
// - An item is shown when the staff member has its permission ('staff' = every staff member).
// - An area is shown when at least one of its items is.
// - The order of the areas follows the staff member's job (areaOrderFor): an owner starts from Money and Sell, a
//   support person from Sell and Customers, an editor from Website.

// overview: the area's own home page (app/admin/hub/[area]); it doesn't by itself make an area visible.
export type AdminNavItem = { href: string; label: string; permission: Permission | 'staff'; icon: string; alsoActive?: string[]; keywords?: string; overview?: boolean }
export type AdminNavSection = { label?: string; items: AdminNavItem[] }
export type AdminArea = { id: AdminAreaId; label: string; icon: string; sections: AdminNavSection[] }
export type AdminAreaId = 'home' | 'sell' | 'stock' | 'money' | 'customers' | 'marketing' | 'website' | 'insights' | 'settings'

export const ADMIN_AREAS: AdminArea[] = [
  { id: 'home', label: 'Home', icon: 'dashboard', sections: [
    { items: [
      { href: '/admin', label: 'Dashboard', permission: 'dashboard.view', icon: 'dashboard' },
    ] },
    { label: 'Team', items: [
      { href: '/admin/notices', label: 'Team notices', permission: 'notices.manage', icon: 'notices' },
      { href: '/admin/team-chat', label: 'Team chat', permission: 'staff', icon: 'teamChat', keywords: 'messages' },
      { href: '/admin/staff-time', label: 'Staff time', permission: 'staff', icon: 'staffTime', keywords: 'clock in hours shifts commission' }, { href: '/admin/staff-activity', label: 'Staff activity', permission: 'activity.view', icon: 'activity', keywords: 'team what did today' },
      { href: '/admin/approvals', label: 'Approvals', permission: 'staff', icon: 'approvals' },
    ] },
    { label: 'You', items: [
      { href: '/admin/profile', label: 'My profile', permission: 'staff', icon: 'users' },
      { href: '/admin/payslips', label: 'My payslips', permission: 'staff', icon: 'payslips', keywords: 'salary pay' },
      { href: '/admin/appearance', label: 'Appearance', permission: 'staff', icon: 'theme', keywords: 'dark mode liquid glass theme' },
    ] },
  ] },
  { id: 'sell', label: 'Sell', icon: 'orders', sections: [
    { items: [{ href: '/admin/hub/sell', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Orders', items: [
      { href: '/admin/orders', label: 'Orders', permission: 'orders.view', icon: 'orders' },
      { href: '/admin/orders/drivers', label: 'Drivers', permission: 'orders.view', icon: 'drivers', keywords: 'delivery' },
      { href: '/admin/returns', label: 'Returns', permission: 'returns.view', icon: 'returns', keywords: 'refunds exchanges' },
      { href: '/admin/draft-orders', label: 'Draft orders', permission: 'draftOrders.view', icon: 'draftOrders' },
      { href: '/admin/order-edits', label: 'Order edits', permission: 'orderEdits.view', icon: 'orderEdits' },
    ] },
    { label: 'In the shop', items: [
      { href: '/admin/pos', label: 'POS', permission: 'settings.view', icon: 'pos', keywords: 'till register cashier shifts' },
    ] },
  ] },
  { id: 'stock', label: 'Stock', icon: 'products', sections: [
    { items: [{ href: '/admin/hub/stock', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Catalog', items: [
      { href: '/admin/products', label: 'Products', permission: 'products.view', icon: 'products' },
      { href: '/admin/collections', label: 'Collections', permission: 'collections.view', icon: 'collections' },
      { href: '/admin/products/prices', label: 'Change prices', permission: 'products.manage', icon: 'prices', keywords: 'bulk price' },
      { href: '/admin/metafields', label: 'Custom fields', permission: 'products.view', icon: 'metafields', keywords: 'metafields' },
    ] },
    { label: 'Inventory', items: [
      { href: '/admin/inventory', label: 'Inventory', permission: 'inventory.view', icon: 'inventory' },
      { href: '/admin/inventory/reorder', label: 'What to reorder', permission: 'inventory.view', icon: 'reorder', keywords: 'low stock' },
      { href: '/admin/inventory/count', label: 'Stock count', permission: 'inventory.view', icon: 'stockCount' },
      { href: '/admin/inventory/stock-takes', label: 'Stock takes', permission: 'inventory.view', icon: 'stockTakes' },
      { href: '/admin/inventory/expiry', label: 'Batches & expiry', permission: 'inventory.view', icon: 'expiry', keywords: 'lots' },
      { href: '/admin/inventory/transfers', label: 'Transfers', permission: 'transfers.view', icon: 'transfers', keywords: 'locations' },
      { href: '/admin/inventory/labels', label: 'Barcode stickers', permission: 'inventory.view', icon: 'labels', keywords: 'labels print' },
    ] },
    { label: 'Buying', items: [
      { href: '/admin/inventory/suppliers', label: 'Suppliers', permission: 'inventory.view', icon: 'suppliers', keywords: 'vendors' },
      { href: '/admin/purchase-orders', label: 'Purchase orders', permission: 'purchaseOrders.view', icon: 'purchaseOrders', keywords: 'po' },
      { href: '/admin/operations', label: 'Operations', permission: 'inventory.view', icon: 'operations' },
    ] },
  ] },
  { id: 'money', label: 'Money', icon: 'books', sections: [
    { items: [{ href: '/admin/hub/money', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Money in', items: [
      { href: '/admin/receivables', label: 'Customer accounts', permission: 'receivables.view', icon: 'receivables', alsoActive: ['/admin/receivables/invoice'], keywords: 'invoices quotes credit notes statements owe' },
    ] },
    { label: 'Money out', items: [
      { href: '/admin/payables', label: 'Supplier bills', permission: 'payables.view', icon: 'payables', alsoActive: ['/admin/payables/statement'], keywords: 'payables repeat bills rent' },
      { href: '/admin/payroll', label: 'Payroll', permission: 'payroll.view', icon: 'payroll', keywords: 'salaries payslips advances' },
    ] },
    { label: 'Books', items: [
      { href: '/admin/books', label: 'Books', permission: 'accounting.view', icon: 'books', alsoActive: ['/admin/books/setup'], keywords: 'accounting journal vat profit loss balance sheet cash forecast month-end' },
      { href: '/admin/bank', label: 'Bank reconciliation', permission: 'accounting.view', icon: 'bank' },
      { href: '/admin/budgets', label: 'Budgets', permission: 'accounting.view', icon: 'budgets' },
      { href: '/admin/fixed-assets', label: 'Fixed assets', permission: 'accounting.view', icon: 'fixedAssets', keywords: 'depreciation' },
      { href: '/admin/stock-value', label: 'Stock value', permission: 'reports.view', icon: 'stockValue', keywords: 'cost' },
    ] },
  ] },
  { id: 'customers', label: 'Customers', icon: 'customers', sections: [
    { items: [{ href: '/admin/hub/customers', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'People', items: [
      { href: '/admin/customers', label: 'Customers', permission: 'customers.view', icon: 'customers' },
      { href: '/admin/customer-segments', label: 'Segments', permission: 'customerSegments.view', icon: 'segments' },
      { href: '/admin/price-lists', label: 'Price lists', permission: 'priceLists.view', icon: 'prices', keywords: 'wholesale prices' },
      { href: '/admin/wholesale', label: 'Wholesale inquiries', permission: 'customers.view', icon: 'wholesale' },
      { href: '/admin/gift-cards', label: 'Gift cards', permission: 'giftCards.view', icon: 'giftCards' },
    ] },
    { label: 'Conversations', items: [
      { href: '/admin/online-store/assistant/live', label: 'Live chat', permission: 'assistant.view', icon: 'liveChat' },
      { href: '/admin/reviews', label: 'Reviews', permission: 'reviews.view', icon: 'reviews' },
      { href: '/admin/questions', label: 'Questions', permission: 'reviews.view', icon: 'questions' },
    ] },
  ] },
  { id: 'marketing', label: 'Marketing', icon: 'discounts', sections: [
    { items: [{ href: '/admin/hub/marketing', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Offers', items: [
      { href: '/admin/coupons', label: 'Discounts', permission: 'coupons.view', icon: 'discounts', keywords: 'coupons codes' },
      { href: '/admin/marketing/quantity-deals', label: 'Quantity deals', permission: 'coupons.view', icon: 'quantityDeals' },
      { href: '/admin/bundles', label: 'Bundles', permission: 'products.view', icon: 'bundles' },
      { href: '/admin/marketing/occasions', label: 'Occasions', permission: 'coupons.view', icon: 'occasions' },
    ] },
    { label: 'Reach', items: [
      { href: '/admin/newsletter', label: 'Email subscribers', permission: 'customers.view', icon: 'newsletter', keywords: 'newsletter' },
      { href: '/admin/push-campaigns', label: 'Push campaigns', permission: 'customers.manage', icon: 'pushCampaigns', keywords: 'notifications' },
      { href: '/admin/marketing/win-back', label: 'Win back', permission: 'customers.view', icon: 'winback' },
    ] },
    { label: 'Loyalty', items: [
      { href: '/admin/marketing/influencers', label: 'Influencers', permission: 'coupons.view', icon: 'influencers' },
      { href: '/admin/marketing/rewards', label: 'Rewards', permission: 'customers.view', icon: 'rewards', keywords: 'coins points' },
      { href: '/admin/marketing/invites', label: 'Invite a friend', permission: 'customers.view', icon: 'invites', keywords: 'referral' },
    ] },
  ] },
  { id: 'website', label: 'Website', icon: 'store', sections: [
    { items: [{ href: '/admin/hub/website', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Online store', items: [
      { href: '/admin/online-store', label: 'Store overview', permission: 'content.view', icon: 'store' },
      { href: '/admin/online-store/theme-editor', label: 'Theme editor', permission: 'content.view', icon: 'theme', keywords: 'design colours' },
      { href: '/admin/online-store/navigation', label: 'Navigation', permission: 'content.view', icon: 'navigation', keywords: 'menu' },
    ] },
    { label: 'Content', items: [
      { href: '/admin/online-store/pages', label: 'Pages', permission: 'content.view', icon: 'pages' },
      { href: '/admin/online-store/blog', label: 'Blog', permission: 'content.view', icon: 'blog' },
      { href: '/admin/online-store/policies', label: 'Policies', permission: 'content.view', icon: 'content', keywords: 'terms privacy refund' },
      { href: '/admin/media', label: 'Files', permission: 'media.view', icon: 'files', keywords: 'images media' },
      { href: '/admin/online-store/redirects', label: 'URL redirects', permission: 'content.view', icon: 'redirects' },
    ] },
    { label: 'Help', items: [
      { href: '/admin/online-store/assistant', label: 'AI assistant', permission: 'assistant.view', icon: 'assistant', keywords: 'chatbot' },
    ] },
  ] },
  { id: 'insights', label: 'Insights', icon: 'analytics', sections: [
    { items: [{ href: '/admin/hub/insights', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { items: [
      { href: '/admin/reports', label: 'Analytics & reports', permission: 'reports.view', icon: 'analytics', keywords: 'sales report' },
      { href: '/admin/live-visitors', label: 'Live visitors', permission: 'reports.view', icon: 'liveVisitors' },
      { href: '/admin/searches', label: 'Searches', permission: 'reports.view', icon: 'searches' },
    ] },
  ] },
  { id: 'settings', label: 'Settings', icon: 'settings', sections: [
    { items: [{ href: '/admin/hub/settings', label: 'Overview', permission: 'staff', icon: 'overview', overview: true }] },
    { label: 'Store', items: [
      { href: '/admin/settings', label: 'Settings', permission: 'settings.view', icon: 'settings', keywords: 'payments email notifications store details' },
      { href: '/admin/shipping', label: 'Shipping', permission: 'shipping.view', icon: 'shipping', keywords: 'delivery zones' },
      { href: '/admin/tax', label: 'Tax', permission: 'tax.view', icon: 'tax', keywords: 'vat' },
    ] },
    { label: 'Team & safety', items: [
      { href: '/admin/users', label: 'Users & roles', permission: 'users.view', icon: 'users', keywords: 'staff permissions' },
      { href: '/admin/activity', label: 'Activity log', permission: 'activity.view', icon: 'activity', keywords: 'audit' },
      // One "Health" entry; its tabs (components/health-tabs.tsx) switch between the three pages.
      { href: '/admin/system', label: 'Health', permission: 'settings.view', icon: 'system', alsoActive: ['/admin/launch', '/admin/website-status'], keywords: 'status launch' },
    ] },
  ] },
]

// The areas in the order that suits each built-in role; a custom role uses the owner's order.
const ORDER: Record<string, AdminAreaId[]> = {
  OWNER: ['home', 'sell', 'stock', 'money', 'customers', 'marketing', 'website', 'insights', 'settings'],
  MANAGER: ['home', 'sell', 'stock', 'customers', 'marketing', 'insights', 'money', 'website', 'settings'],
  SUPPORT: ['home', 'sell', 'customers', 'stock', 'marketing', 'website', 'insights', 'money', 'settings'],
  EDITOR: ['home', 'website', 'stock', 'marketing', 'customers', 'insights', 'sell', 'money', 'settings'],
}
export function areaOrderFor(role: string, custom = false): AdminAreaId[] {
  if (custom) return ORDER.OWNER
  if (role === 'SUPER_ADMIN' || role === 'ADMIN') return ORDER.OWNER
  return ORDER[role] ?? ORDER.OWNER
}

// The areas this person sees: only items they may open, only areas with something left, in their order.
export function visibleAreas(can: (permission: Permission) => boolean, role: string, custom = false): AdminArea[] {
  const order = areaOrderFor(role, custom)
  return ADMIN_AREAS
    .map(area => ({ ...area, sections: area.sections.map(s => ({ ...s, items: s.items.filter(i => i.permission === 'staff' || can(i.permission)) })).filter(s => s.items.length) }))
    // An area whose only page left is its overview has nothing for this person.
    .filter(area => area.sections.some(s => s.items.some(i => !i.overview)))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
}

export const areaItems = (area: AdminArea) => area.sections.flatMap(s => s.items)
const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p)
export function pathMatches(pathname: string, href: string) {
  const path = norm(pathname), target = norm(href)
  if (target === '/admin') return path === '/admin'
  return path === target || path.startsWith(`${target}/`)
}
export const itemMatches = (pathname: string, item: AdminNavItem) => pathMatches(pathname, item.href) || !!item.alsoActive?.some(h => pathMatches(pathname, h))

// The page the address belongs to: the most specific item that matches (so /admin/inventory/reorder is "What to
// reorder", not "Inventory"), and its area. Pages not listed (a customer's statement, one order) fall under the item
// whose address they start with; anything else is Home.
export function locate(areas: AdminArea[], pathname: string): { area: AdminArea | null; item: AdminNavItem | null } {
  let best: { area: AdminArea; item: AdminNavItem; len: number } | null = null
  for (const area of areas) for (const item of areaItems(area)) {
    if (!itemMatches(pathname, item)) continue
    const len = Math.max(norm(item.href).length, ...(item.alsoActive ?? []).filter(h => pathMatches(pathname, h)).map(h => norm(h).length))
    if (!best || len > best.len) best = { area, item, len }
  }
  return best ? { area: best.area, item: best.item } : { area: areas.find(a => a.id === 'home') ?? areas[0] ?? null, item: null }
}

// Where an area's tab goes: its home page (its first item: the overview, or the Dashboard for Home).
export const areaHref = (area: AdminArea) => areaItems(area)[0]?.href ?? '/admin'
export const HUB_AREAS = ['sell', 'stock', 'money', 'customers', 'marketing', 'website', 'insights', 'settings'] as const

// Things to do, found by the search (Ctrl K) as well as pages (docs/admin-redesign-2026-12.md). Each opens its page,
// with ?open=... where the page then starts with that form open (lib/admin-open.ts).
export type AdminAction = { label: string; href: string; permission: Permission; icon: string; keywords?: string }
export const ADMIN_ACTIONS: AdminAction[] = [
  { label: 'Create an order', href: '/admin/orders/new', permission: 'orders.manage', icon: 'orders', keywords: 'new order sale' },
  { label: 'Add a product', href: '/admin/products/new', permission: 'products.manage', icon: 'products', keywords: 'new product item' },
  { label: 'New draft order', href: '/admin/draft-orders/new', permission: 'draftOrders.manage', icon: 'draftOrders', keywords: 'quote' },
  { label: 'New purchase order', href: '/admin/purchase-orders/new', permission: 'purchaseOrders.manage', icon: 'purchaseOrders', keywords: 'po buy stock supplier' },
  { label: 'Move stock between locations', href: '/admin/inventory/transfers/new', permission: 'transfers.manage', icon: 'transfers', keywords: 'transfer' },
  { label: 'New invoice', href: '/admin/receivables?open=invoice', permission: 'receivables.manage', icon: 'receivables', keywords: 'bill customer charge' },
  { label: 'New supplier bill', href: '/admin/payables?open=bill', permission: 'payables.manage', icon: 'payables', keywords: 'expense rent' },
  { label: 'Record a supplier payment', href: '/admin/payables?open=payment', permission: 'payables.manage', icon: 'payables', keywords: 'pay supplier' },
  { label: 'Record a staff advance', href: '/admin/payroll?open=advance', permission: 'payroll.manage', icon: 'payroll', keywords: 'loan salary' },
]
export const visibleActions = (can: (permission: Permission) => boolean) => ADMIN_ACTIONS.filter(a => can(a.permission))

// Pinned pages follow the staff member's account (every device), in a setting of their own.
export const navPinsKey = (userId: string) => `admin.navPins:${userId}`
export const MAX_PINS = 20
export function parsePins(value: unknown): string[] {
  let list: unknown = value
  if (typeof value === 'string') { try { list = JSON.parse(value) } catch { return [] } }
  if (!Array.isArray(list)) return []
  const known = new Set(ADMIN_AREAS.flatMap(areaItems).map(i => i.href))
  return [...new Set(list.filter((x): x is string => typeof x === 'string' && known.has(x)))].slice(0, MAX_PINS)
}
