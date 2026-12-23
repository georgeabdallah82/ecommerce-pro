import { db } from '@/lib/prisma'
import { getShopLocationId, freeUnits, sellingRows } from '@/lib/shop-stock'
import { sellsWithoutStock } from '@/lib/inventory'
import { getSellingConfig } from '@/lib/selling-config'

// "Free gift on orders over $X" (Settings > Selling tools): the gift line checkout adds to an
// order whose products reach the amount, while the gift product is in stock. Priced at 0 and
// reserved like any other item, so stock stays right.
export async function freeGiftFor(subtotal: number) {
  const cfg = (await getSellingConfig().catch(() => null))?.freeGift
  if (!cfg || subtotal < cfg.threshold) return null
  const product = await db.product.findFirst({ where: { id: cfg.productId, status: 'ACTIVE' }, include: { variants: true, inventory: true, images: { orderBy: { sortOrder: 'asc' } } } })
  if (!product) return null
  // The website's stock only (lib/shop-stock.ts): the gift is reserved at checkout like any online line.
  const shopLocationId = await getShopLocationId()
  const stockFor = (variantId: string | null) => {
    if (sellsWithoutStock(product)) return Infinity
    return freeUnits(sellingRows(product.inventory, variantId, 'online', shopLocationId))
  }
  // A product with options gives the first option still in stock.
  const variant = product.variants.length ? product.variants.find(v => stockFor(v.id) > 0) : null
  if (product.variants.length ? !variant : stockFor(null) <= 0) return null
  return {
    product,
    image: product.images[0]?.url || '',
    line: {
      productId: product.id,
      variantId: variant?.id ?? null,
      name: `${product.name}${variant ? ` — ${variant.name}` : ''} (Free gift)`,
      sku: variant?.sku ?? product.sku,
      quantity: 1,
      unitPrice: 0,
      totalPrice: 0,
      unitCost: product.costPrice ?? null,
      taxable: false,
    },
  }
}
