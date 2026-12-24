import { hasRealDatabase } from '@/lib/prisma'
import { postInTransaction } from '@/lib/accounting-sync'
import { stockAdjustmentPosting } from '@/lib/accounting'

// Removes one product and every row that hangs off it. Used by the single-product delete and the
// bulk delete on the products list. Callers must check for past orders first: a product that
// appears in an order is archived instead, so the order history stays intact.
export async function deleteProductCascade(client: any, product: { id: string; inventory: { id: string; quantity: number }[] }, actorId: string | null = null) {
  const id = product.id
  await client.$transaction(async (tx: any) => {
    // No hard foreign keys under MongoDB, so every dependent collection is cleared explicitly
    // (same manual-cascade approach the variant-removal code in the product editor uses) rather
    // than relying on Prisma's declared onDelete: Cascade, which MongoDB doesn't enforce.
    for (const inv of product.inventory) if (inv.quantity > 0) await tx.inventoryMovement.create({ data: { inventoryId: inv.id, type: 'ADJUSTMENT', quantity: -inv.quantity, reason: 'Product deleted', referenceId: id } })
    // The stock leaves the books too, at average cost (docs/erp-stock-control-2026-12.md). Posted here and now: the
    // movement above goes with the stock rows below, so the posting run would never see it.
    const onHand = product.inventory.reduce((n, inv) => n + Math.max(0, inv.quantity), 0)
    if (onHand && hasRealDatabase()) {
      const row = await tx.product.findUnique({ where: { id }, select: { name: true, costPrice: true } })
      const value = onHand * (row?.costPrice ?? 0)
      if (value) await postInTransaction(tx, stockAdjustmentPosting({ documentKey: `productdel:${id}`, date: new Date(), memo: `Product deleted with stock: ${row?.name ?? id}`.slice(0, 120), value: -value }), actorId)
    }
    await tx.inventoryItem.deleteMany({ where: { productId: id } })
    await tx.productImage.deleteMany({ where: { productId: id } })
    await tx.productVariant.deleteMany({ where: { productId: id } })
    await tx.productTag.deleteMany({ where: { productId: id } })
    await tx.metafieldValue.deleteMany({ where: { ownerType: 'PRODUCT', ownerId: id } })
    await tx.collectionProduct.deleteMany({ where: { productId: id } })
    await tx.review.deleteMany({ where: { productId: id } })
    await tx.wishlistItem.deleteMany({ where: { productId: id } })
    await tx.product.delete({ where: { id } })
  })
}
