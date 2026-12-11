import { db } from '@/lib/prisma'
import { requirePermission } from '@/lib/auth'
import { routeError } from '@/lib/api-error'
import { json } from '@/lib/utils'
import { availableQuantity } from '@/lib/inventory'

// The till's product list (docs/till-2026-12.md): what can be sold at the counter, with its price and how many are on
// the shelf. ?q= is typed text or a scanned barcode. A barcode or SKU that matches exactly comes back as `exact`, so a
// scan goes straight into the cart; otherwise products whose name, SKU or barcode contain the text.
const NO_STORE = { 'Cache-Control': 'no-store' }

type Row = Awaited<ReturnType<typeof load>>[number]
const load = (where: object, take: number) => db.product.findMany({
  where: { status: 'ACTIVE', giftCard: false, ...where },
  orderBy: [{ featured: 'desc' }, { name: 'asc' }],
  take,
  select: {
    id: true, name: true, sku: true, barcode: true, basePrice: true, trackInventory: true, continueSellingWhenOutOfStock: true,
    images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
    variants: { select: { id: true, name: true, sku: true, barcode: true, price: true }, orderBy: { name: 'asc' } },
    inventory: { select: { variantId: true, quantity: true, reserved: true } },
  },
})

function shape(p: Row) {
  const unlimited = !p.trackInventory || p.continueSellingWhenOutOfStock
  const stockOf = (variantId: string | null) => {
    if (unlimited) return null
    const own = variantId ? p.inventory.filter(i => i.variantId === variantId) : []
    const rows = own.length ? own : p.inventory.filter(i => !i.variantId)
    return rows.reduce((sum, r) => sum + availableQuantity(r), 0)
  }
  return {
    id: p.id, name: p.name, sku: p.sku, barcode: p.barcode, price: p.basePrice, image: p.images[0]?.url ?? null,
    stock: p.variants.length ? null : stockOf(null),
    variants: p.variants.map(v => ({ id: v.id, name: v.name, sku: v.sku, barcode: v.barcode, price: v.price ?? p.basePrice, stock: stockOf(v.id) })),
  }
}

export async function GET(req: Request) {
  try {
    await requirePermission('pos.sell')
    const q = (new URL(req.url).searchParams.get('q') || '').trim().slice(0, 100)
    if (!q) return json({ products: (await load({}, 60)).map(shape), exact: null }, { headers: NO_STORE })

    // A scan: the product or option with exactly this barcode or SKU.
    const [product, variant] = await Promise.all([
      db.product.findFirst({ where: { status: 'ACTIVE', giftCard: false, OR: [{ barcode: q }, { sku: q }] }, select: { id: true } }),
      db.productVariant.findFirst({ where: { OR: [{ barcode: q }, { sku: q }], product: { status: 'ACTIVE', giftCard: false } }, select: { id: true, productId: true } }),
    ])
    const exactProductId = variant?.productId ?? product?.id ?? null
    if (exactProductId) {
      const [row] = await load({ id: exactProductId }, 1)
      if (row) return json({ products: [shape(row)], exact: { productId: row.id, variantId: variant?.id ?? null } }, { headers: NO_STORE })
    }
    const rows = await load({ OR: [
      { name: { contains: q, mode: 'insensitive' } },
      { sku: { contains: q, mode: 'insensitive' } },
      { barcode: { contains: q } },
      { variants: { some: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { barcode: { contains: q } }, { name: { contains: q, mode: 'insensitive' } }] } } },
    ] }, 60)
    return json({ products: rows.map(shape), exact: null }, { headers: NO_STORE })
  } catch (e) { return routeError(e, 'Unable to load products', 400, NO_STORE) }
}
