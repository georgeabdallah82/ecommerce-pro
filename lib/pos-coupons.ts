import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { discountAmount, misconfigured, type LineItem } from '@/lib/discounts'
import { orderedBefore, usedCodeBefore } from '@/lib/customer-history'
import { getStoreIdentity } from '@/lib/store-identity'

// Discount codes at the POS (docs/pos-coupons-loyalty-2026-12.md): the same codes as online (Admin › Discounts), with
// the same rules: active, dates, how many times it can be used, minimum spend, which products, once per customer, first
// order only. What only makes sense online is refused plainly: free delivery and a friend's invite code. A sale takes
// either a code or a hand-given discount, never both.
export type PosCustomer = { userId?: string | null; phone?: string | null; email?: string | null }

export function normalizeCode(raw: unknown) {
  return String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 64)
}

export async function priceCoupon(rawCode: unknown, lines: { productId: string; quantity: number; unitPrice: number; totalPrice: number }[], subtotal: number, customer: PosCustomer) {
  const code = normalizeCode(rawCode)
  if (!code) return null
  const coupon = await db.coupon.findUnique({ where: { code } })
  if (!coupon || !coupon.isActive || coupon.isAutomatic) throw userError(`“${code}” is not a discount code the shop has. Check the spelling.`, 409, 'COUPON_INVALID')
  const now = new Date()
  if (misconfigured(coupon)) throw userError('This discount is not set up correctly. Ask the owner to check it in Admin › Discounts.', 409, 'COUPON_INVALID')
  if (coupon.type === 'FREE_SHIPPING') throw userError('This code is for free delivery online; it gives nothing in the shop.', 409, 'COUPON_INVALID')
  if (coupon.startsAt && coupon.startsAt > now) throw userError('This code is not active yet.', 409, 'COUPON_INVALID')
  if (coupon.expiresAt && coupon.expiresAt < now) throw userError('This code has expired.', 409, 'COUPON_INVALID')
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) throw userError('This code has been used as many times as it can be.', 409, 'COUPON_INVALID')
  if (coupon.minSubtotal !== null && subtotal < coupon.minSubtotal) throw userError(`This code needs a sale of at least ${(coupon.minSubtotal / 100).toFixed(2)}.`, 409, 'COUPON_INVALID')
  if (coupon.oncePerCustomer || coupon.firstOrderOnly) {
    if (!customer.userId && !customer.phone && !customer.email) throw userError('This code is once per customer: add the customer (their account, phone or email) first.', 409, 'COUPON_NEEDS_CUSTOMER')
    const country = (await getStoreIdentity().catch(() => ({ country: 'Lebanon' }))).country
    if (coupon.oncePerCustomer && await usedCodeBefore(coupon.code, customer, country)) throw userError('This customer has already used this code.', 409, 'COUPON_INVALID')
    if (coupon.firstOrderOnly) {
      const before = (customer.userId && await db.order.findFirst({ where: { userId: customer.userId, status: { not: 'CANCELLED' } }, select: { id: true } })) || await orderedBefore(customer.phone, customer.email, country)
      if (before) throw userError('This code is for a first order only, and this customer has bought before.', 409, 'COUPON_INVALID')
    }
  }
  // The POS charges no tax, so every line counts as not taxable.
  const items: LineItem[] = lines.map(l => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, totalPrice: l.totalPrice, taxable: false }))
  const split = await discountAmount(coupon, items)
  const discount = Math.min(subtotal, split.total)
  if (discount <= 0) throw userError('This code does not apply to anything in this sale.', 409, 'COUPON_INVALID')
  return { id: coupon.id, code: coupon.code, discount, maxUses: coupon.maxUses }
}

// Counted in the sale's transaction: a code at its last use is taken by one sale only.
export async function useCoupon(tx: any, coupon: { id: string; maxUses: number | null }) {
  const counted = await tx.coupon.updateMany({ where: { id: coupon.id, isActive: true, ...(coupon.maxUses !== null ? { usedCount: { lt: coupon.maxUses } } : {}) }, data: { usedCount: { increment: 1 } } })
  if (counted.count !== 1) throw userError('This code was just used up. Remove it and charge again.', 409, 'COUPON_INVALID')
}
