// Bringing a saved cart up to date with the store. Carts live in the shopper's browser, so a
// price change, an archived product or a sold-out size only showed up as a surprise at checkout
// (or, for cash on delivery, as a different amount at the door).

export type CartLineCheck = {
  productId: string
  variantId: string | null
  status: 'ok' | 'unavailable'
  price?: number
  // Units that can still be bought; null when stock isn't limited.
  available?: number | null
  // Which stock the line sells from, by checkout's rule (lib/inventory.ts): an option with its own stock rows has
  // its own pool, every other option of the product shares the product's rows. Lines with the same pool share
  // `available`. Missing (older responses): the line is counted on its own.
  pool?: string
}

type SyncableItem = { productId: string; variantId?: string | null; name: string; price: number; quantity: number; bundleId?: string | null }

const lineKey = (productId: string, variantId?: string | null) => `${productId}:${variantId || 'default'}`

// `t` puts the notices in the shopper's language (components/lang-provider.tsx); English without it.
export function applyCartValidation<T extends SyncableItem>(items: T[], checks: CartLineCheck[], t: (text: string, vars?: Record<string, string | number>) => string = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m))) {
  const byKey = new Map(checks.map(c => [lineKey(c.productId, c.variantId), c]))
  const changes: string[] = []
  const next: T[] = []
  // Units still free in each pool, spent in cart order: options sharing the product's stock (Red and Blue with 3
  // between them), or the same option added alone and in a bundle, can't together go past what checkout will sell.
  const left = new Map<string, number>()
  for (const item of items) {
    const check = byKey.get(lineKey(item.productId, item.variantId))
    if (!check) { next.push(item); continue }
    if (check.status === 'unavailable' || check.available === 0) {
      changes.push(t('{name} is no longer available and was removed.', { name: item.name }))
      continue
    }
    let updated = item
    if (typeof check.price === 'number' && check.price !== item.price) {
      changes.push(t('The price of {name} changed.', { name: item.name }))
      updated = { ...updated, price: check.price }
    }
    if (typeof check.available === 'number') {
      const pool = check.pool || `${lineKey(item.productId, item.variantId)}${item.bundleId ? `:bundle:${item.bundleId}` : ''}`
      const free = left.get(pool) ?? check.available
      if (free <= 0) {
        changes.push(t('The rest of our stock of {name} is already in your cart, so it was removed.', { name: item.name }))
        continue
      }
      if (free < updated.quantity) {
        changes.push(free < check.available
          ? t('Only {n} more of {name} can be added: the rest of our stock is already in your cart. Your quantity was updated.', { n: free, name: item.name })
          : t('Only {n} of {name} left. Your quantity was updated.', { n: free, name: item.name }))
        updated = { ...updated, quantity: free }
      }
      left.set(pool, free - updated.quantity)
    }
    next.push(updated)
  }
  return { items: next, changes }
}
