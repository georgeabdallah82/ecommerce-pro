import { requirePermission } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { json } from '@/lib/utils'
import { routeError } from '@/lib/api-error'
import { userError } from '@/lib/user-error'
import { getStoreCurrency } from '@/lib/store-currency'
import { AVERAGE_COST_KEY, BAND_LABELS } from '@/lib/stock-value'
import { loadStockValue, recentCostChanges } from '@/lib/stock-value-server'

const NO_STORE = { 'Cache-Control': 'no-store' }
const csvCell = (v: unknown) => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }

// Admin > Finance > Stock value (docs/erp-stock-value-2026-12.md). GET: totals, by location, every product with stock,
// slow-stock bands and recent cost changes (?format=csv: the products as a spreadsheet). POST { averageCost }: turn
// cost updates from deliveries on or off (inventory.manage).
export async function GET(req: Request) {
  try {
    const user = await requirePermission('reports.view')
    const url = new URL(req.url)
    const [stock, currency, costs] = await Promise.all([loadStockValue(), getStoreCurrency(), recentCostChanges(url.searchParams.get('product') || undefined, 100)])
    if (url.searchParams.get('format') === 'csv') {
      const m = (c: number | null) => c === null ? '' : (c / 100).toFixed(2)
      const rows = [['Product', 'SKU', 'On hand', 'Cost each', 'Stock value at cost', 'Price each', 'Stock value at price', 'Last sold (days ago)', 'Sold in 90 days', 'Days of stock', 'Status'],
        ...stock.rows.map(r => [r.name, r.sku, r.onHand, m(r.cost), m(r.value), m(r.price), m(r.retail), r.daysSinceSale ?? 'never', r.sold90, r.coverDays ?? '', BAND_LABELS[r.band]])]
      return new Response(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n', { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="stock-value-${new Date().toISOString().slice(0, 10)}.csv"` } })
    }
    return json({ currency, ...stock, costs, canManage: hasPermission(user, 'inventory.manage') }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to load stock value', 500, NO_STORE)
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requirePermission('inventory.manage')
    const body = await req.json().catch(() => null) as { averageCost?: unknown } | null
    if (typeof body?.averageCost !== 'boolean') throw userError('The request was not valid.', 400)
    const value = body.averageCost ? 'true' : 'false'
    await db.$transaction(async tx => {
      await tx.setting.upsert({ where: { key: AVERAGE_COST_KEY }, create: { key: AVERAGE_COST_KEY, value }, update: { value } })
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'inventory.average_cost_setting', entity: 'Setting', entityId: AVERAGE_COST_KEY, metadataJson: JSON.stringify({ on: body.averageCost }) } })
    })
    return json({ averageCost: body.averageCost }, { headers: NO_STORE })
  } catch (e) {
    return routeError(e, 'Unable to save', 400, NO_STORE)
  }
}
