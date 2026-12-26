// A Home page for each person (docs/admin-custom-home-2026-12.md): which blocks their Home shows, and in what order.
// Kept on the staff account. A block someone may not see (money, stock, activity) stays hidden whatever they choose.

export const HOME_BLOCKS = [
  { id: 'attention', label: 'Needs your attention', hint: 'Orders to confirm, approvals, low stock, overdue bills and more' },
  { id: 'needs', label: 'Quick counts', hint: 'Orders to fulfill, low stock and reviews to approve' },
  { id: 'kpis', label: 'Today at a glance', hint: 'Sales, orders, visitors and conversion today' },
  { id: 'revenue', label: 'Revenue by day', hint: 'Sales per day for 7, 14, 30 or 90 days, against the days before' },
  { id: 'views', label: 'My saved views', hint: 'Your saved list views, one click away' },
  { id: 'charts', label: 'Orders per month and this month so far', hint: 'Charts of the last 12 months' },
  { id: 'sales', label: 'Sales', hint: 'Net sales against a year earlier' },
  { id: 'orders', label: 'Recent orders and low stock', hint: 'The latest orders and what is running low' },
  { id: 'products', label: 'Top products and recent activity', hint: 'Best sellers and what staff changed' },
] as const

export type HomeBlockId = typeof HOME_BLOCKS[number]['id']
export type HomeLayout = { order: HomeBlockId[]; hidden: HomeBlockId[] }

const IDS = HOME_BLOCKS.map(b => b.id) as HomeBlockId[]
const isId = (x: unknown): x is HomeBlockId => typeof x === 'string' && (IDS as string[]).includes(x)

export const homeLayoutKey = (userId: string) => `admin.homeLayout:${userId}`
// The quick counts repeat part of "Needs your attention", so they start hidden; anyone can show them again.
export const DEFAULT_HOME: HomeLayout = { order: [...IDS], hidden: ['needs'] }

// Every block appears once in `order` (new blocks join at their default place); `hidden` holds only known blocks.
export function parseHomeLayout(value: unknown): HomeLayout {
  let raw: unknown = value
  if (typeof value === 'string') { try { raw = JSON.parse(value) } catch { return DEFAULT_HOME } }
  if (!raw || typeof raw !== 'object') return DEFAULT_HOME
  const r = raw as { order?: unknown; hidden?: unknown }
  const order = [...new Set(Array.isArray(r.order) ? r.order.filter(isId) : [])]
  // A block missing from a saved layout (one added since) goes right after the block before it in the standard order.
  for (const id of IDS) {
    if (order.includes(id)) continue
    const before = IDS.slice(0, IDS.indexOf(id)).reverse().find(b => order.includes(b))
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
  }
  const hidden = [...new Set(Array.isArray(r.hidden) ? r.hidden.filter(isId) : [])]
  return { order, hidden }
}
