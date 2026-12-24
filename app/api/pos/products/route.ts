import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { stockView } from '@/lib/pos-stock'
import { getShopLocationId } from '@/lib/shop-stock'
import { getReceiptSettings } from '@/lib/pos-receipt'
import { getStoreTimezone } from '@/lib/store-timezone'
import { expiredOnShelf, type ExpiredOnShelf } from '@/lib/stock-control-server'

// The POS's product list (docs/till-2026-12.md): what can be sold at the counter, its price and how many are on the
// shelf (lib/pos-stock.ts: options that share the product's stock share one count). ?q= is typed text or a scanned
// code. Only a barcode or SKU that matches exactly comes back as `exact` (a scan goes straight into the cart); a code
// that matches something not for sale comes back as `unavailable`, with the reason, instead of "nothing found".
const NO_STORE = { 'Cache-Control': 'no-store' }
const LIMIT = 40
// The offline catalog: every sellable product, up to this many.
const CATALOG_LIMIT = 3000
// Gift cards are sold at the POS too (docs/pos-retail-2026-12.md): the card is made when the sale is recorded.
const SELLABLE = { status: 'ACTIVE' as const }

type Row = Awaited<ReturnType<typeof load>>[number]
const load = (where: object, take: number) => db.product.findMany({
  where: { ...SELLABLE, ...where },
  orderBy: [{ featured: 'desc' }, { name: 'asc' }],
  take,
  select: {
    id: true, name: true, sku: true, barcode: true, basePrice: true, trackInventory: true, continueSellingWhenOutOfStock: true,
    images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
    variants: { select: { id: true, name: true, sku: true, barcode: true, price: true }, orderBy: { name: 'asc' } },
    inventory: { select: { variantId: true, quantity: true, reserved: true, locationId: true } },
  },
})

function shapeFor(p: Row, shopLocationId: string | null, expired?: Record<string, ExpiredOnShelf>) {
  const stock = stockView(p, shopLocationId)
  return {
    // Expired stock still on the shelf, per option ('' = the product): the till warns before selling it
    // (docs/erp-stock-control-2026-12.md).
    ...(expired ? { expired } : {}),
    id: p.id, name: p.name, sku: p.sku, barcode: p.barcode, price: p.basePrice, image: p.images[0]?.url ?? null,
    stock: stock.total, pool: stock.productPool, pools: stock.pools,
    variants: p.variants.map(v => { const pool = stock.unlimited ? null : stock.variantPools[v.id]; return { id: v.id, name: v.name, sku: v.sku, barcode: v.barcode, price: v.price ?? p.basePrice, pool, stock: pool ? stock.pools[pool] ?? 0 : null } }),
  }
}

// A code that matches a product or option exactly, sellable or not.
async function exactMatch(code: string) {
  const [variant, product] = await Promise.all([
    db.productVariant.findFirst({ where: { OR: [{ barcode: code }, { sku: code }] }, select: { id: true, name: true, product: { select: { id: true, name: true, status: true, giftCard: true } } } }),
    db.product.findFirst({ where: { OR: [{ barcode: code }, { sku: code }] }, select: { id: true, name: true, status: true, giftCard: true } }),
  ])
  const hit = variant ? { product: variant.product, variantId: variant.id, label: `${variant.product.name} — ${variant.name}` } : product ? { product, variantId: null, label: product.name } : null
  if (!hit) return null
  const reason = hit.product.status === 'DRAFT' ? 'is a draft, not for sale yet' : hit.product.status === 'ARCHIVED' ? 'is archived, no longer for sale' : null
  return { productId: hit.product.id, variantId: hit.variantId, label: hit.label, reason }
}

export async function GET(req: Request) {
  try {
    await requirePermission('pos.sell')
    const shop = await getShopLocationId()
    // Expired lots on the shelf for the products answered (one query, none when nothing has expired).
    let expired = new Map<string, Record<string, ExpiredOnShelf>>()
    const shape = (p: Row) => shapeFor(p, shop, expired.get(p.id))
    const withExpiry = async (rows: Row[]) => { expired = await expiredOnShelf(rows.map(r => r.id), shop).catch(() => new Map()); return rows.map(shape) }
    const params = new URL(req.url).searchParams
    // ?catalog=1: every sellable product, which the till keeps on the device to find and scan items while the internet
    // is down (docs/pos-offline-2026-12.md).
    if (params.get('catalog') === '1') {
      // With the receipt template, so a sale made offline still gets a receipt (marked pending).
      const [rows, receipt, timezone] = await Promise.all([load({}, CATALOG_LIMIT), getReceiptSettings(), getStoreTimezone()])
      return json({ products: await withExpiry(rows), receipt: { settings: receipt, timezone }, at: new Date().toISOString() }, { headers: NO_STORE })
    }
    const q = (params.get('q') || '').trim().slice(0, 100)
    if (!q) return json({ products: await withExpiry(await load({}, LIMIT)), exact: null, unavailable: null }, { headers: NO_STORE })

    const exact = await exactMatch(q)
    if (exact?.reason) return json({ products: [], exact: null, unavailable: { label: exact.label, reason: exact.reason } }, { headers: NO_STORE })
    if (exact) {
      const [row] = await load({ id: exact.productId }, 1)
      if (row) return json({ products: await withExpiry([row]), exact: { productId: row.id, variantId: exact.variantId }, unavailable: null }, { headers: NO_STORE })
    }
    // One character: names, SKUs and barcodes that start with it (anything containing it would be most of the shop).
    const contains = q.length === 1
      ? [{ name: { startsWith: q, mode: 'insensitive' } }, { sku: { startsWith: q, mode: 'insensitive' } }, { barcode: { startsWith: q } }]
      : [
        { name: { contains: q, mode: 'insensitive' } },
        { sku: { contains: q, mode: 'insensitive' } },
        { barcode: { contains: q } },
        { variants: { some: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { barcode: { contains: q } }, { name: { contains: q, mode: 'insensitive' } }] } } },
      ]
    const rows = await load({ OR: contains }, LIMIT)
    return json({ products: await withExpiry(rows), exact: null, unavailable: null }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load products', 400, NO_STORE) }
}
