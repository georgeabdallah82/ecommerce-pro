import { requirePermission } from '@/lib/auth'
import { getShopLocationId, freeUnits, sellingRows } from '@/lib/shop-stock'
import { db } from '@/lib/prisma'
import { listShippingRates } from '@/lib/pricing'
import { getStoreIdentity } from '@/lib/store-identity'
import ManualOrderForm, { type PickProduct } from '@/components/manual-order-form'

// Units left to sell, or null when the product isn't stock-tracked (always sellable). Same rule as
// lib/inventory.ts reserveStock: a variant's own stock rows, else the product's shared rows; a staff-made order is an
// online order, so never the shop's own stock (lib/shop-stock.ts).
function available(product: { trackInventory: boolean; continueSellingWhenOutOfStock: boolean; inventory: { variantId: string | null; quantity: number; reserved: number; locationId: string | null }[] }, variantId: string | null, shopLocationId: string | null) {
  if (!product.trackInventory || product.continueSellingWhenOutOfStock) return null
  return freeUnits(sellingRows(product.inventory, variantId, 'online', shopLocationId))
}

export default async function NewManualOrderPage() {
  await requirePermission('orders.manage')
  const store = await getStoreIdentity()
  const [products, customers, rates] = await Promise.all([
    db.product.findMany({ where: { status: 'ACTIVE' }, include: { variants: true, inventory: true, images: { orderBy: { sortOrder: 'asc' }, take: 1 } }, orderBy: { name: 'asc' }, take: 500 }),
    db.user.findMany({ where: { role: 'CUSTOMER', isActive: true }, select: { id: true, name: true, email: true, phone: true }, orderBy: { name: 'asc' }, take: 500 }),
    listShippingRates(store.country).catch(() => []),
  ])
  const shopLocationId = await getShopLocationId()
  const pick: PickProduct[] = products.map(p => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    price: p.basePrice,
    image: p.images[0]?.url || '',
    stock: available(p, null, shopLocationId),
    variants: p.variants.map(v => ({ id: v.id, name: v.name, price: v.price ?? p.basePrice, stock: available(p, v.id, shopLocationId) })),
  }))
  return <ManualOrderForm products={pick} customers={customers} rates={rates.map(r => ({ id: r.id, name: r.name, price: r.price, freeAbove: r.freeAbove }))} storeCountry={store.country} />
}
