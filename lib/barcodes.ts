import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { isUniqueConflict } from '@/lib/error-classify'
import { IN_STORE_MAX, IN_STORE_PREFIX, inStoreCode, inStoreNumber, isInStoreCode } from '@/lib/barcode-codes'
import { barcodeElsewhere } from '@/lib/product-uniqueness'

// The shop's own barcodes (docs/pos-barcodes-2026-12.md): products and options with no barcode on the box get an
// EAN-13 from the in-store range (2000000000015, 2000000000022, ...). Each code is new, never one already used as a
// barcode or SKU anywhere, and is printed on the Barcode stickers. Codes already set are never changed.

export type BarcodeTarget = { productId: string; variantId: string | null }
export const MAX_ASSIGN = 2000

export function parseTargets(raw: unknown): BarcodeTarget[] {
  const list = Array.isArray(raw) ? raw : []
  if (!list.length) throw userError('Choose the products to give barcodes to.')
  if (list.length > MAX_ASSIGN) throw userError(`At most ${MAX_ASSIGN} at a time.`)
  const seen = new Set<string>()
  const out: BarcodeTarget[] = []
  for (const key of list) {
    const [productId, variantId] = String(key ?? '').split(':')
    if (!productId || productId.length > 64 || (variantId && variantId.length > 64)) throw userError('Unknown product.')
    const k = `${productId}:${variantId || ''}`
    if (seen.has(k)) continue
    seen.add(k); out.push({ productId, variantId: variantId || null })
  }
  return out
}

// The highest in-store number already used, on products or options.
async function highestInStore(tx: any): Promise<number> {
  let top = 0
  for (const model of [tx.product, tx.productVariant]) {
    const rows = await model.findMany({ where: { barcode: { startsWith: IN_STORE_PREFIX } }, select: { barcode: true }, orderBy: { barcode: 'desc' }, take: 50 })
    for (const r of rows) if (isInStoreCode(r.barcode)) top = Math.max(top, inStoreNumber(r.barcode))
  }
  return top
}

// Gives each chosen product or option with no barcode the next free in-store code. One transaction: all or none.
// Two people doing it at once: the database refuses the same code twice, and the whole batch is tried again.
export async function assignInStoreBarcodes(raw: unknown) {
  const targets = parseTargets(raw)
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async (tx: any) => {
        const products = await tx.product.findMany({ where: { id: { in: [...new Set(targets.map(t => t.productId))] } }, select: { id: true, name: true, barcode: true, variants: { select: { id: true, name: true, barcode: true } } } })
        const byId = new Map<string, any>(products.map((p: any) => [p.id, p]))
        let next = await highestInStore(tx)
        const assigned: { productId: string; variantId: string | null; name: string; code: string }[] = []
        let skipped = 0
        for (const t of targets) {
          const product = byId.get(t.productId)
          const variant = t.variantId ? product?.variants.find((v: any) => v.id === t.variantId) : null
          if (!product || (t.variantId && !variant)) throw userError('A product in the list no longer exists. Reload the page.', 409)
          if ((variant ?? product).barcode) { skipped++; continue }
          let code = ''
          // A code someone typed in as a SKU could sit in the range: step over it.
          for (;;) {
            if (++next > IN_STORE_MAX) throw userError('The in-store barcode range is full.')
            code = inStoreCode(next)
            if (!(await barcodeElsewhere(tx, [code]))) break
          }
          if (variant) await tx.productVariant.update({ where: { id: variant.id }, data: { barcode: code } })
          else await tx.product.update({ where: { id: product.id }, data: { barcode: code } })
          assigned.push({ productId: product.id, variantId: variant?.id ?? null, name: product.name + (variant ? ` — ${variant.name}` : ''), code })
        }
        return { assigned, skipped }
      }, { requireTransaction: true } as any)
    } catch (error) {
      if (attempt < 3 && isUniqueConflict(error)) continue
      throw error
    }
  }
}
